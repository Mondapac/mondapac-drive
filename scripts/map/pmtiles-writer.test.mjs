// The PMTiles writer and the extract, checked with the `pmtiles` reader the panel's map uses:
// a synthetic source archive served over HTTP in byte ranges, cut to a bbox, read back.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { extractArea } from './fetch-base-map.mjs';
import {
  COMPRESSION,
  buildDirectories,
  headerBytes,
  pmtiles,
  serializeDirectory,
  tilesInBbox,
} from './pmtiles-writer.mjs';

/** An archive whose tile z/x/y holds the text "z/x/y" (or `body(tile)`), gzipped. */
function archive(tiles, bbox, maxZoom, body = ({ z, x, y }) => `${z}/${x}/${y}`) {
  const parts = [];
  const entries = [];
  let offset = 0;
  for (const tile of tiles) {
    const bytes = gzipSync(Buffer.from(body(tile)));
    entries.push({ tileId: tile.tileId, offset, length: bytes.length, runLength: 1 });
    parts.push(bytes);
    offset += bytes.length;
  }
  const { root, leaves } = buildDirectories(entries);
  const meta = gzipSync(Buffer.from(JSON.stringify({ vector_layers: [{ id: 'roads' }] })));
  const head = headerBytes({
    rootOffset: 127,
    rootLength: root.length,
    metadataOffset: 127 + root.length,
    metadataLength: meta.length,
    leafOffset: 127 + root.length + meta.length,
    leafLength: leaves.length,
    dataOffset: 127 + root.length + meta.length + leaves.length,
    dataLength: offset,
    addressedTiles: entries.length,
    tileEntries: entries.length,
    tileContents: entries.length,
    tileCompression: COMPRESSION.gzip,
    tileType: 1,
    minZoom: 0,
    maxZoom,
    bbox,
    centerZoom: 0,
  });
  return Buffer.concat([head, root, meta, leaves, ...parts]);
}

/** Serves one buffer with byte ranges, as build.protomaps.com does. */
async function serve(bytes) {
  const server = createServer((request, response) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (match === null) {
      response.writeHead(200, { 'content-length': bytes.length });
      response.end(bytes);
      return;
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), bytes.length - 1);
    response.writeHead(206, {
      'content-range': `bytes ${start}-${end}/${bytes.length}`,
      'content-length': end - start + 1,
    });
    response.end(bytes.subarray(start, end + 1));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/build.pmtiles`, server };
}

/** Reads an archive file with the pmtiles reader. */
function reader(file) {
  const bytes = readFileSync(file);
  return new pmtiles.PMTiles({
    getKey: () => file,
    getBytes: async (offset, length) => ({
      data: bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + length),
    }),
  });
}

const text = async (archiveReader, z, x, y) => {
  const found = await archiveReader.getZxy(z, x, y);
  return found === undefined ? undefined : Buffer.from(found.data).toString();
};

test('cuts the bbox out of a served archive, and the panel reader reads every tile', async () => {
  const world = [-180, -85, 180, 85];
  const source = archive(tilesInBbox(world, 6), world, 6);
  const { url, server } = await serve(source);
  try {
    // A ZZ-like area (Auckland) and an AU-like one (Brisbane), at zoom 6.
    for (const bbox of [
      [174.6, -37, 175, -36.7],
      [152.6, -27.95, 153.6, -26.75],
    ]) {
      const target = path.join(mkdtempSync(path.join(tmpdir(), 'extract-')), 'X.pmtiles');
      const kept = await extractArea(url, { bbox, maxZoom: 6 }, target);
      const wanted = tilesInBbox(bbox, 6);
      assert.equal(kept, wanted.length);
      const cut = reader(target);
      const header = await cut.getHeader();
      assert.equal(header.maxZoom, 6);
      assert.equal(header.tileCompression, COMPRESSION.gzip);
      assert.ok(Math.abs(header.minLon - bbox[0]) < 1e-6);
      for (const { z, x, y } of wanted) assert.equal(await text(cut, z, x, y), `${z}/${x}/${y}`);
      // A tile outside the bbox is not in the cut.
      assert.equal(await text(cut, 6, 0, 0), undefined);
      assert.deepEqual(await cut.getMetadata(), { vector_layers: [{ id: 'roads' }] });
    }
  } finally {
    server.close();
  }
});

test('stores identical tiles once (the sea), keeps the zoom the source has', async () => {
  const bbox = [150, -30, 160, -20];
  const tiles = tilesInBbox(bbox, 7);
  const { url, server } = await serve(archive(tiles, bbox, 7, () => 'sea'));
  try {
    const target = path.join(mkdtempSync(path.join(tmpdir(), 'extract-')), 'X.pmtiles');
    await extractArea(url, { bbox, maxZoom: 15 }, target);
    const cut = reader(target);
    const header = await cut.getHeader();
    assert.equal(header.maxZoom, 7);
    assert.equal(header.numTileContents, 1);
    for (const { z, x, y } of tiles) assert.equal(await text(cut, z, x, y), 'sea');
  } finally {
    server.close();
  }
});

test('moves entries to leaf directories when the root would pass 16 KiB', async () => {
  const bbox = [-180, -85, 180, 85];
  const tiles = tilesInBbox(bbox, 8); // 87,381 tiles
  // Tiles of uneven sizes, as real ones are, so the directory does not compress to nothing.
  const body = ({ z, x, y }) => {
    const noise = createHash('sha512').update(`${z}/${x}/${y}`).digest('hex');
    return `${z}/${x}/${y} ${noise.slice(0, Number.parseInt(noise.slice(0, 2), 16) % 128)}`;
  };
  const bytes = archive(tiles, bbox, 8, body);
  const header = await reader(writeTemp(bytes)).getHeader();
  assert.ok(header.leafDirectoryLength > 0);
  assert.ok(header.rootDirectoryLength + 127 <= 16_384);
  const back = reader(writeTemp(bytes));
  for (const { z, x, y } of [tiles[0], tiles[9_999], tiles[50_000], tiles.at(-1)]) {
    assert.equal(await text(back, z, x, y), body({ z, x, y }));
  }
});

test('writes a directory the spec way: counts, deltas, then offsets with 0 for contiguous', () => {
  const bytes = gunzipSync(
    serializeDirectory([
      { tileId: 0, offset: 0, length: 10, runLength: 1 },
      { tileId: 5, offset: 10, length: 4, runLength: 2 },
    ]),
  );
  assert.deepEqual([...bytes], [2, 0, 5, 1, 2, 10, 4, 1, 0]);
});

function writeTemp(bytes) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'archive-')), 'A.pmtiles');
  writeFileSync(file, bytes);
  return file;
}

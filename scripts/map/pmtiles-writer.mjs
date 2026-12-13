// A small PMTiles v3 writer (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md) for
// `pnpm map:fetch`: the base map extract is cut in plain Node, so no Go tool, no unzip and no
// GitHub download is needed on the owner's machine (handoff 61, Windows fix).
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

/**
 * The `pmtiles` reader the panel already depends on (pnpm keeps it under apps/panel): its tile id
 * rule and its reader, so the writer and every reader agree.
 */
export const pmtiles = await import(
  pathToFileURL(
    createRequire(path.join(import.meta.dirname, '../../apps/panel/package.json')).resolve(
      'pmtiles',
    ),
  ).href
);
const { zxyToTileId } = pmtiles;

export const HEADER_BYTES = 127;
/** The root directory must fit, with the header, in the first 16 KiB a reader fetches. */
const ROOT_LIMIT = 16_384 - HEADER_BYTES;
export const COMPRESSION = { unknown: 0, none: 1, gzip: 2 };

function writeVarint(out, value) {
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
}

/** Entries `{ tileId, offset, length, runLength }`, sorted by tileId, as gzip bytes. */
export function serializeDirectory(entries) {
  const out = [];
  writeVarint(out, entries.length);
  let last = 0;
  for (const entry of entries) {
    writeVarint(out, entry.tileId - last);
    last = entry.tileId;
  }
  for (const entry of entries) writeVarint(out, entry.runLength);
  for (const entry of entries) writeVarint(out, entry.length);
  entries.forEach((entry, index) => {
    const previous = entries[index - 1];
    if (previous !== undefined && entry.offset === previous.offset + previous.length) {
      writeVarint(out, 0);
    } else {
      writeVarint(out, entry.offset + 1);
    }
  });
  return gzipSync(Buffer.from(out));
}

/**
 * The root directory and the leaf directories (one buffer) for the tile entries: everything in the
 * root when it fits in the first 16 KiB, otherwise leaves of as many entries as it takes.
 */
export function buildDirectories(entries) {
  const whole = serializeDirectory(entries);
  if (whole.length <= ROOT_LIMIT) return { root: whole, leaves: Buffer.alloc(0) };
  for (let leafSize = 4096; ; leafSize *= 2) {
    const rootEntries = [];
    const leafParts = [];
    let offset = 0;
    for (let at = 0; at < entries.length; at += leafSize) {
      const chunk = entries.slice(at, at + leafSize);
      const bytes = serializeDirectory(chunk);
      rootEntries.push({ tileId: chunk[0].tileId, offset, length: bytes.length, runLength: 0 });
      leafParts.push(bytes);
      offset += bytes.length;
    }
    const root = serializeDirectory(rootEntries);
    if (root.length <= ROOT_LIMIT) return { root, leaves: Buffer.concat(leafParts) };
  }
}

/** The 127-byte header. `h` holds the spec's fields (offsets and lengths in bytes). */
export function headerBytes(h) {
  const buf = Buffer.alloc(HEADER_BYTES);
  buf.write('PMTiles', 0, 'latin1');
  buf.writeUInt8(3, 7);
  const u64 = [
    h.rootOffset,
    h.rootLength,
    h.metadataOffset,
    h.metadataLength,
    h.leafOffset,
    h.leafLength,
    h.dataOffset,
    h.dataLength,
    h.addressedTiles,
    h.tileEntries,
    h.tileContents,
  ];
  u64.forEach((value, index) => buf.writeBigUInt64LE(BigInt(value), 8 + index * 8));
  buf.writeUInt8(1, 96); // clustered: tile data in tile id order
  buf.writeUInt8(COMPRESSION.gzip, 97); // directories and metadata
  buf.writeUInt8(h.tileCompression, 98);
  buf.writeUInt8(h.tileType, 99);
  buf.writeUInt8(h.minZoom, 100);
  buf.writeUInt8(h.maxZoom, 101);
  const e7 = (degrees) => Math.round(degrees * 1e7);
  const [west, south, east, north] = h.bbox;
  buf.writeInt32LE(e7(west), 102);
  buf.writeInt32LE(e7(south), 106);
  buf.writeInt32LE(e7(east), 110);
  buf.writeInt32LE(e7(north), 114);
  buf.writeUInt8(h.centerZoom, 118);
  buf.writeInt32LE(e7((west + east) / 2), 119);
  buf.writeInt32LE(e7((south + north) / 2), 123);
  return buf;
}

/** The tiles z/x/y that cover a bbox at zooms 0..maxZoom, in tile id order. */
export function tilesInBbox([west, south, east, north], maxZoom) {
  const lonToX = (lon, n) => Math.floor(((lon + 180) / 360) * n);
  const latToY = (lat, n) => {
    const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  };
  const tiles = [];
  for (let z = 0; z <= maxZoom; z += 1) {
    const n = 2 ** z;
    const clamp = (v) => Math.max(0, Math.min(n - 1, v));
    for (let x = clamp(lonToX(west, n)); x <= clamp(lonToX(east, n)); x += 1) {
      for (let y = clamp(latToY(north, n)); y <= clamp(latToY(south, n)); y += 1) {
        tiles.push({ z, x, y, tileId: zxyToTileId(z, x, y) });
      }
    }
  }
  return tiles.sort((a, b) => a.tileId - b.tileId);
}

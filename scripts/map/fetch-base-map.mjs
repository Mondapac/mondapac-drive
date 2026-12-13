// The self-hosted base map of the operations panel (handoff 61). Cuts a Market's area
// (config/maps/<CODE>.json) out of the latest Protomaps daily build of OpenStreetMap into
// `<CODE>.pmtiles`, and downloads the fonts and sprites its style uses, into one folder the panel
// serves itself (PANEL_MAP_DATA_DIR). No tile provider, no key and no cost per map view: the
// download happens once, here, and again only to refresh the streets.
//
//   pnpm map:fetch --market AU [--out apps/panel/map-data] [--source <url or file>]
//
// Plain Node (Windows, macOS, Linux alike): the tiles are read from the build in byte ranges and
// written into a new archive (scripts/map/pmtiles-writer.mjs); no other tool is installed. Needs
// internet access to build.protomaps.com (map data) and protomaps.github.io (fonts and sprites).
// About 15,000 tiles and a few hundred MB for a city at maxZoom 15; several minutes.
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import {
  COMPRESSION,
  buildDirectories,
  headerBytes,
  pmtiles,
  tilesInBbox,
} from './pmtiles-writer.mjs';

const root = path.resolve(import.meta.dirname, '../..');

/** The fonts the Protomaps style names; apps/panel/src/server/map-data.ts lists the same. */
export const FONTS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
/** Glyph ranges of 256 code points, as MapLibre asks for them. */
export const RANGES = Array.from({ length: 256 }, (_, i) => `${i * 256}-${i * 256 + 255}`);
export const SPRITE_FILES = ['light', 'dark'].flatMap((name) =>
  ['.json', '.png', '@2x.json', '@2x.png'].map((end) => `${name}${end}`),
);
const ASSETS = 'https://protomaps.github.io/basemaps-assets';
const BUILDS = 'https://build.protomaps.com';

/** A Market's extract settings; throws on anything malformed. */
export function parseMapArea(json, market) {
  const { bbox, maxZoom } = json ?? {};
  if (json?.market !== market)
    throw new Error(`config/maps/${market}.json: market is not ${market}`);
  const [west, south, east, north] = Array.isArray(bbox) ? bbox : [];
  const ok =
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox.every((value) => typeof value === 'number' && Number.isFinite(value)) &&
    west >= -180 &&
    east <= 180 &&
    west < east &&
    south >= -90 &&
    north <= 90 &&
    south < north;
  if (!ok) throw new Error(`config/maps/${market}.json: bbox must be [west, south, east, north]`);
  if (!Number.isInteger(maxZoom) || maxZoom < 8 || maxZoom > 15) {
    throw new Error(`config/maps/${market}.json: maxZoom must be a whole number from 8 to 15`);
  }
  return { bbox: [west, south, east, north], maxZoom };
}

/** The daily build names to try, newest first ("20261212.pmtiles"). */
export function buildNames(today, days = 10) {
  return Array.from({ length: days }, (_, back) => {
    const day = new Date(today.getTime() - back * 86_400_000);
    return `${day.toISOString().slice(0, 10).replaceAll('-', '')}.pmtiles`;
  });
}

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
}

/** Retries a network step: a long download meets the odd reset or 5xx. */
async function retry(what, task, tries = 5) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= tries) throw new Error(`${what}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

async function download(url, file) {
  await retry(url, () => downloadOnce(url, file));
}

async function downloadOnce(url, file) {
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error(`${url}: HTTP ${response.status}`);
  mkdirSync(path.dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
}

/** The newest daily build that exists, or the --source given. */
async function latestBuild(source) {
  if (source !== undefined) return source;
  for (const name of buildNames(new Date())) {
    // One byte, not HEAD: some hosts answer HEAD differently from the range reads that follow.
    const response = await fetch(`${BUILDS}/${name}`, { headers: { range: 'bytes=0-0' } });
    await response.body?.cancel();
    if (response.ok) return `${BUILDS}/${name}`;
  }
  throw new Error(`No daily build found at ${BUILDS} in the last 10 days; pass --source <url>.`);
}

/** Runs `task` over `items`, `width` at a time. */
async function inBatches(items, width, task) {
  for (let at = 0; at < items.length; at += width) {
    await Promise.all(items.slice(at, at + width).map(task));
  }
}

/**
 * Cuts `area` out of the PMTiles archive at `source` (a URL) into `target`: every tile of the
 * bbox at zooms 0..maxZoom, read by the `pmtiles` reader in byte ranges, gzipped again, identical
 * tiles stored once, then one clustered v3 archive. Returns the number of tiles kept.
 */
export async function extractArea(source, area, target, { width = 32, log = () => {} } = {}) {
  const archive = new pmtiles.PMTiles(source);
  const header = await archive.getHeader();
  const metadata = await archive.getMetadata();
  const maxZoom = Math.min(area.maxZoom, header.maxZoom);
  const wanted = tilesInBbox(area.bbox, maxZoom);
  const dataFile = `${target}.data`;
  const data = openSync(dataFile, 'w');
  const entries = [];
  const stored = new Map();
  let dataLength = 0;
  let done = 0;
  let nextReport = 0;
  try {
    for (let at = 0; at < wanted.length; at += width) {
      const batch = wanted.slice(at, at + width);
      const bodies = await Promise.all(
        batch.map(({ z, x, y }) =>
          retry(`tile ${z}/${x}/${y}`, async () => (await archive.getZxy(z, x, y))?.data),
        ),
      );
      batch.forEach((tile, index) => {
        const body = bodies[index];
        if (body === undefined) return;
        const bytes = Buffer.from(body);
        const key = createHash('sha256').update(bytes).digest('hex');
        let place = stored.get(key);
        if (place === undefined) {
          const packed = gzipSync(bytes);
          writeSync(data, packed);
          place = { offset: dataLength, length: packed.length };
          dataLength += packed.length;
          stored.set(key, place);
        }
        const last = entries.at(-1);
        if (
          last !== undefined &&
          last.offset === place.offset &&
          last.tileId + last.runLength === tile.tileId
        ) {
          last.runLength += 1;
        } else {
          entries.push({ tileId: tile.tileId, ...place, runLength: 1 });
        }
      });
      done += batch.length;
      if (done >= nextReport) {
        log(`${done} / ${wanted.length} tiles`);
        nextReport += Math.ceil(wanted.length / 20);
      }
    }
  } finally {
    closeSync(data);
  }
  const { root, leaves } = buildDirectories(entries);
  const meta = gzipSync(Buffer.from(JSON.stringify(metadata)));
  const rootOffset = 127;
  const metadataOffset = rootOffset + root.length;
  const leafOffset = metadataOffset + meta.length;
  const dataOffset = leafOffset + leaves.length;
  const head = headerBytes({
    rootOffset,
    rootLength: root.length,
    metadataOffset,
    metadataLength: meta.length,
    leafOffset,
    leafLength: leaves.length,
    dataOffset,
    dataLength,
    addressedTiles: entries.reduce((sum, entry) => sum + entry.runLength, 0),
    tileEntries: entries.length,
    tileContents: stored.size,
    tileCompression: COMPRESSION.gzip,
    tileType: header.tileType,
    minZoom: 0,
    maxZoom,
    bbox: area.bbox,
    centerZoom: Math.min(maxZoom, 11),
  });
  const out = openSync(target, 'w');
  try {
    for (const part of [head, root, meta, leaves]) writeSync(out, part);
  } finally {
    closeSync(out);
  }
  await pipeline(createReadStream(dataFile), createWriteStream(target, { flags: 'a' }));
  rmSync(dataFile);
  return entries.reduce((sum, entry) => sum + entry.runLength, 0);
}

async function main() {
  const market = option('market');
  if (market === undefined || !/^[A-Z]{2}$/.test(market)) {
    throw new Error('Usage: pnpm map:fetch --market AU [--out <folder>] [--source <url>]');
  }
  const area = parseMapArea(
    JSON.parse(readFileSync(path.join(root, 'config/maps', `${market}.json`), 'utf8')),
    market,
  );
  const out = path.resolve(
    option('out', process.env.PANEL_MAP_DATA_DIR ?? path.join(root, 'apps/panel/map-data')),
  );
  mkdirSync(out, { recursive: true });

  const source = await latestBuild(option('source'));
  console.log(
    `map:fetch: cutting ${market} ${area.bbox.join(',')} (zoom 0-${area.maxZoom}) out of ${source}`,
  );
  const target = path.join(out, `${market}.pmtiles`);
  const partial = `${target}.partial`;
  const kept = await extractArea(source, area, partial, {
    log: (text) => console.log(`map:fetch: ${text}`),
  });
  if (kept === 0) throw new Error(`no tile of ${market}'s area was found in ${source}`);
  // The panel reads only a finished file: a new name in one step (a new ETag for open pages).
  renameSync(partial, target);

  console.log('map:fetch: fonts and sprites');
  const fonts = FONTS.flatMap((font) => RANGES.map((range) => ({ font, range })));
  await inBatches(fonts, 16, ({ font, range }) =>
    download(
      `${ASSETS}/fonts/${encodeURIComponent(font)}/${range}.pbf`,
      path.join(out, 'fonts', font, `${range}.pbf`),
    ),
  );
  await inBatches(SPRITE_FILES, 4, (name) =>
    download(`${ASSETS}/sprites/v4/${name}`, path.join(out, 'sprites', name)),
  );
  await writeFile(
    path.join(out, `${market}.source.txt`),
    `${source}\nbbox ${area.bbox.join(',')} maxzoom ${area.maxZoom}\n` +
      'Map data (c) OpenStreetMap contributors, ODbL; Protomaps basemap.\n',
  );
  console.log(
    `map:fetch: done. Set PANEL_MAP_DATA_DIR=${out} (or keep the default) and restart the panel.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error) => {
    console.error(`map:fetch: ${error.message}`);
    process.exit(1);
  });
}

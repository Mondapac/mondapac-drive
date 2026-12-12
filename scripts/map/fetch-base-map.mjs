// The self-hosted base map of the operations panel (handoff 61). Cuts a Market's area
// (config/maps/<CODE>.json) out of the latest Protomaps daily build of OpenStreetMap into
// `<CODE>.pmtiles`, and downloads the fonts and sprites its style uses, into one folder the panel
// serves itself (PANEL_MAP_DATA_DIR). No tile provider, no key and no cost per map view: the
// download happens once, here, and again only to refresh the streets.
//
//   pnpm map:fetch --market AU [--out apps/panel/map-data] [--source <url or file>]
//
// Needs internet access to github.com (the pmtiles tool, unless `pmtiles` is on PATH),
// build.protomaps.com (the map data) and protomaps.github.io (fonts and sprites). About
// 100-300 MB for a city at maxZoom 15; a few minutes.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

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

/** The name of a go-pmtiles release file for this machine, or null when there is none. */
export function pmtilesAsset(version, platform = process.platform, arch = process.arch) {
  const os = { linux: 'Linux', darwin: 'Darwin', win32: 'Windows' }[platform];
  const cpu = { x64: 'x86_64', arm64: 'arm64' }[arch];
  if (os === undefined || cpu === undefined) return null;
  return `go-pmtiles_${version}_${os}_${cpu}.${os === 'Linux' ? 'tar.gz' : 'zip'}`;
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

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error(`${url}: HTTP ${response.status}`);
  mkdirSync(path.dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
}

function onPath(command) {
  const found = spawnSync(command, ['version'], { stdio: 'ignore' });
  return found.error === undefined && found.status === 0;
}

/** The pmtiles tool: the one on PATH, else the latest release kept in .dev/tools/pmtiles. */
async function pmtilesTool() {
  if (onPath('pmtiles')) return 'pmtiles';
  const folder = path.join(root, '.dev/tools/pmtiles');
  const binary = path.join(folder, process.platform === 'win32' ? 'pmtiles.exe' : 'pmtiles');
  if (existsSync(binary)) return binary;
  const release = await (
    await fetch('https://api.github.com/repos/protomaps/go-pmtiles/releases/latest', {
      headers: { accept: 'application/vnd.github+json' },
    })
  ).json();
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  const name = pmtilesAsset(version);
  const asset = (release.assets ?? []).find((entry) => entry.name === name);
  if (name === null || asset === undefined) {
    throw new Error(
      `No pmtiles tool for ${process.platform}/${process.arch}: install it from ` +
        'https://github.com/protomaps/go-pmtiles/releases and put it on PATH.',
    );
  }
  const archive = path.join(folder, name);
  console.log(`map:fetch: downloading the pmtiles tool ${version}`);
  await download(asset.browser_download_url, archive);
  // tar reads both .tar.gz and (on Windows 10+ and macOS) .zip.
  execFileSync('tar', ['-xf', archive, '-C', folder], { stdio: 'inherit' });
  rmSync(archive);
  return binary;
}

/** The newest daily build that exists, or the --source given. */
async function latestBuild(source) {
  if (source !== undefined) return source;
  for (const name of buildNames(new Date())) {
    const response = await fetch(`${BUILDS}/${name}`, { method: 'HEAD' });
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

  const tool = await pmtilesTool();
  const source = await latestBuild(option('source'));
  console.log(
    `map:fetch: cutting ${market} ${area.bbox.join(',')} (zoom 0-${area.maxZoom}) out of ${source}`,
  );
  const target = path.join(out, `${market}.pmtiles`);
  const partial = `${target}.partial`;
  execFileSync(
    tool,
    ['extract', source, partial, `--bbox=${area.bbox.join(',')}`, `--maxzoom=${area.maxZoom}`],
    { stdio: 'inherit' },
  );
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

// The self-hosted base map (handoff 61): a Protomaps extract of each Market's service areas,
// `<MARKET>.pmtiles`, with the fonts and sprites its style needs, in one folder the panel serves
// itself (PANEL_MAP_DATA_DIR, filled by `pnpm map:fetch`). No tile provider, no key, no cost per
// request. PANEL_MAP_STYLE_URL, when set, still wins (an override for a paid provider).
import 'server-only';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { BaseMap } from '../live-map/base-style.ts';
import type { MapConfig } from './map-config.ts';

const MARKET_ID = /^[A-Z]{2}$/;
/** The fonts the Protomaps style names (`text-font`), in glyph ranges of 256. */
export const MAP_FONTS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'] as const;
export const MAP_SPRITES = ['light', 'dark'] as const;

/** The base map of a Market, or null when there is none (the page then says so). */
export function baseMapFor(config: MapConfig, marketId: string | undefined): BaseMap | null {
  if (config.styleUrl !== null) return { kind: 'style', url: config.styleUrl };
  if (marketId === undefined || !MARKET_ID.test(marketId)) return null;
  if (!existsSync(path.join(config.dataDir, `${marketId}.pmtiles`))) return null;
  return {
    kind: 'self-hosted',
    market: marketId,
    labels: MAP_FONTS.every((font) =>
      existsSync(path.join(config.dataDir, 'fonts', font, '0-255.pbf')),
    ),
    sprites: MAP_SPRITES.every((name) =>
      ['.json', '.png', '@2x.json', '@2x.png'].every((end) =>
        existsSync(path.join(config.dataDir, 'sprites', `${name}${end}`)),
      ),
    ),
  };
}

export interface MapDataFile {
  /** Relative to the data folder, built only from the matched parts (never the raw path). */
  readonly relative: string;
  readonly contentType: string;
}

const RANGE_FILE = /^\d{1,5}-\d{1,5}\.pbf$/;

/**
 * The file a request under `/map-data/` names, or null for anything else. Only three shapes are
 * served, each checked part by part, so no path can leave the folder: `<MARKET>.pmtiles`,
 * `fonts/<one of MAP_FONTS>/<from>-<to>.pbf` and `sprites/<light|dark>[@2x].<json|png>`.
 */
export function mapDataFile(segments: readonly string[]): MapDataFile | null {
  const [first, second, third] = segments;
  if (segments.length === 1 && first !== undefined) {
    const market = /^([A-Z]{2})\.pmtiles$/.exec(first)?.[1];
    return market === undefined
      ? null
      : { relative: `${market}.pmtiles`, contentType: 'application/vnd.pmtiles' };
  }
  if (segments.length === 3 && first === 'fonts' && second !== undefined && third !== undefined) {
    // MapLibre asks for a font stack; the Protomaps style names one font per stack.
    const font = MAP_FONTS.find((name) => name === second);
    if (font === undefined || !RANGE_FILE.test(third)) return null;
    return { relative: path.join('fonts', font, third), contentType: 'application/x-protobuf' };
  }
  if (segments.length === 2 && first === 'sprites' && second !== undefined) {
    const match = /^(light|dark)(@2x)?\.(json|png)$/.exec(second);
    if (match === null) return null;
    return {
      relative: path.join('sprites', `${match[1]}${match[2] ?? ''}.${match[3]}`),
      contentType: match[3] === 'json' ? 'application/json' : 'image/png',
    };
  }
  return null;
}

/**
 * One `bytes=` range of a file of `size` bytes (PMTiles reads the archive in ranges). null: no
 * usable Range header, so the whole file is sent; 'unsatisfiable': a 416.
 */
export function byteRange(
  header: string | null,
  size: number,
): { readonly start: number; readonly end: number } | 'unsatisfiable' | null {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null; // several ranges or another unit: answer the whole file
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  if (from === '') {
    const suffix = Number(to);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(from);
  if (start >= size) return 'unsatisfiable';
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (end < start) return 'unsatisfiable';
  return { start, end };
}

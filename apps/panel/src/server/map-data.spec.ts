import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMapConfig } from './map-config.ts';
import { baseMapFor, byteRange, MAP_FONTS, MAP_SPRITES, mapDataFile } from './map-data.ts';

describe('mapDataFile', () => {
  it('names the three kinds of file, built from the matched parts only', () => {
    expect(mapDataFile(['AU.pmtiles'])).toEqual({
      relative: 'AU.pmtiles',
      contentType: 'application/vnd.pmtiles',
    });
    expect(mapDataFile(['ZZ.pmtiles'])?.relative).toBe('ZZ.pmtiles');
    expect(mapDataFile(['fonts', 'Noto Sans Regular', '0-255.pbf'])?.relative).toBe(
      path.join('fonts', 'Noto Sans Regular', '0-255.pbf'),
    );
    expect(mapDataFile(['sprites', 'dark@2x.png'])).toEqual({
      relative: path.join('sprites', 'dark@2x.png'),
      contentType: 'image/png',
    });
  });

  it.each([
    [['..', 'AU.pmtiles']],
    [['../AU.pmtiles']],
    [['au.pmtiles']],
    [['AUS.pmtiles']],
    [['fonts', '..', '0-255.pbf']],
    [['fonts', 'Noto Sans Regular', '../../x.pbf']],
    [['fonts', 'Arial', '0-255.pbf']],
    [['sprites', 'light.svg']],
    [['sprites', '../light.json']],
    [['config.json']],
    [[]],
  ])('refuses %j', (segments) => {
    expect(mapDataFile(segments)).toBeNull();
  });
});

describe('byteRange', () => {
  it('reads one range, an open end and a suffix', () => {
    expect(byteRange('bytes=0-16383', 100_000)).toEqual({ start: 0, end: 16_383 });
    expect(byteRange('bytes=99000-', 100_000)).toEqual({ start: 99_000, end: 99_999 });
    expect(byteRange('bytes=-100', 100_000)).toEqual({ start: 99_900, end: 99_999 });
    expect(byteRange('bytes=10-999999', 100)).toEqual({ start: 10, end: 99 });
  });

  it('sends the whole file without a usable header, and 416 past the end', () => {
    expect(byteRange(null, 10)).toBeNull();
    expect(byteRange('bytes=0-1,5-6', 10)).toBeNull();
    expect(byteRange('items=0-1', 10)).toBeNull();
    expect(byteRange('bytes=10-', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=5-2', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=-0', 10)).toBe('unsatisfiable');
  });
});

describe('baseMapFor', () => {
  const folder = () => mkdtempSync(path.join(tmpdir(), 'map-data-'));
  const config = (dataDir: string, style = '') =>
    parseMapConfig({ PANEL_MAP_DATA_DIR: dataDir, PANEL_MAP_STYLE_URL: style });

  it('has no base map without the Market extract', () => {
    const dir = folder();
    writeFileSync(path.join(dir, 'AU.pmtiles'), 'x');
    expect(baseMapFor(config(dir), 'ZZ')).toBeNull();
    expect(baseMapFor(config(dir), undefined)).toBeNull();
  });

  it("draws the Market's extract, with labels and icons once fonts and sprites are there", () => {
    const dir = folder();
    for (const market of ['AU', 'ZZ']) writeFileSync(path.join(dir, `${market}.pmtiles`), 'x');
    expect(baseMapFor(config(dir), 'ZZ')).toEqual({
      kind: 'self-hosted',
      market: 'ZZ',
      labels: false,
      sprites: false,
    });
    for (const font of MAP_FONTS) {
      mkdirSync(path.join(dir, 'fonts', font), { recursive: true });
      writeFileSync(path.join(dir, 'fonts', font, '0-255.pbf'), 'x');
    }
    mkdirSync(path.join(dir, 'sprites'));
    for (const name of MAP_SPRITES) {
      for (const end of ['.json', '.png', '@2x.json', '@2x.png']) {
        writeFileSync(path.join(dir, 'sprites', `${name}${end}`), 'x');
      }
    }
    expect(baseMapFor(config(dir), 'AU')).toEqual({
      kind: 'self-hosted',
      market: 'AU',
      labels: true,
      sprites: true,
    });
  });

  it('lets PANEL_MAP_STYLE_URL override the extract', () => {
    const dir = folder();
    writeFileSync(path.join(dir, 'AU.pmtiles'), 'x');
    expect(baseMapFor(config(dir, 'https://tiles.example.com/style.json'), 'AU')).toEqual({
      kind: 'style',
      url: 'https://tiles.example.com/style.json',
    });
  });
});

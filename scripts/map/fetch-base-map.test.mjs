import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { FONTS, RANGES, buildNames, parseMapArea, pmtilesAsset } from './fetch-base-map.mjs';

const root = path.resolve(import.meta.dirname, '../..');

test('reads the AU area, and a synthetic ZZ one', () => {
  const au = JSON.parse(readFileSync(path.join(root, 'config/maps/AU.json'), 'utf8'));
  const area = parseMapArea(au, 'AU');
  assert.equal(area.bbox.length, 4);
  assert.ok(area.maxZoom >= 8 && area.maxZoom <= 15);
  assert.deepEqual(
    parseMapArea({ market: 'ZZ', bbox: [174.6, -37, 175, -36.7], maxZoom: 14 }, 'ZZ'),
    {
      bbox: [174.6, -37, 175, -36.7],
      maxZoom: 14,
    },
  );
});

test('refuses a malformed area', () => {
  for (const bad of [
    { market: 'ZZ', bbox: [1, 2, 3], maxZoom: 14 },
    { market: 'ZZ', bbox: [3, 2, 1, 4], maxZoom: 14 },
    { market: 'ZZ', bbox: [1, 2, 3, 4], maxZoom: 16 },
    { market: 'ZZ', bbox: 'x', maxZoom: 14 },
    { market: 'AU', bbox: [1, 2, 3, 4], maxZoom: 14 },
  ]) {
    assert.throws(() => parseMapArea(bad, 'ZZ'));
  }
});

test('names the pmtiles release file for each machine', () => {
  assert.equal(pmtilesAsset('1.2.3', 'linux', 'x64'), 'go-pmtiles_1.2.3_Linux_x86_64.tar.gz');
  assert.equal(pmtilesAsset('1.2.3', 'win32', 'x64'), 'go-pmtiles_1.2.3_Windows_x86_64.zip');
  assert.equal(pmtilesAsset('1.2.3', 'darwin', 'arm64'), 'go-pmtiles_1.2.3_Darwin_arm64.zip');
  assert.equal(pmtilesAsset('1.2.3', 'aix', 'x64'), null);
});

test('tries the daily builds newest first', () => {
  assert.deepEqual(buildNames(new Date('2026-12-01T05:00:00Z'), 3), [
    '20261201.pmtiles',
    '20261130.pmtiles',
    '20261129.pmtiles',
  ]);
});

test('fetches every glyph range of the fonts the panel serves', () => {
  assert.equal(RANGES.length, 256);
  assert.equal(RANGES[0], '0-255');
  assert.equal(RANGES.at(-1), '65280-65535');
  const served = readFileSync(path.join(root, 'apps/panel/src/server/map-data.ts'), 'utf8');
  for (const font of FONTS) assert.ok(served.includes(`'${font}'`), font);
});

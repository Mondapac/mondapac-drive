import { describe, expect, it } from 'vitest';
import { selfHostedStyle } from './base-style.ts';

const origin = 'http://admin.localhost:3002';

describe('selfHostedStyle', () => {
  it("reads the Market's extract, fonts and sprites from the panel's own origin", () => {
    for (const market of ['AU', 'ZZ']) {
      const style = selfHostedStyle(
        { kind: 'self-hosted', market, labels: true, sprites: true },
        { origin, dark: false, locale: 'en-AU' },
      );
      expect(style.sources['protomaps']).toMatchObject({
        type: 'vector',
        url: `pmtiles://${origin}/map-data/${market}.pmtiles`,
      });
      expect(style.glyphs).toBe(`${origin}/map-data/fonts/{fontstack}/{range}.pbf`);
      expect(style.sprite).toBe(`${origin}/map-data/sprites/light`);
      expect(JSON.stringify(style)).not.toMatch(/https:\/\/(?!protomaps\.com|openstreetmap\.org)/);
    }
  });

  it('follows dark mode', () => {
    const style = selfHostedStyle(
      { kind: 'self-hosted', market: 'AU', labels: true, sprites: true },
      { origin, dark: true, locale: 'en-AU' },
    );
    expect(style.sprite).toBe(`${origin}/map-data/sprites/dark`);
  });

  it('leaves out text without fonts and icons without sprites, so nothing asks for a missing file', () => {
    const style = selfHostedStyle(
      { kind: 'self-hosted', market: 'ZZ', labels: false, sprites: false },
      { origin, dark: false, locale: 'en' },
    );
    expect(style.glyphs).toBeUndefined();
    expect(style.sprite).toBeUndefined();
    expect(style.layers.length).toBeGreaterThan(10);
    for (const layer of style.layers) {
      const layout = (layer as { layout?: Record<string, unknown> }).layout ?? {};
      expect(layout['text-field'], layer.id).toBeUndefined();
      expect(layout['icon-image'], layer.id).toBeUndefined();
    }
  });
});

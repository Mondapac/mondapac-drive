// The MapLibre style of the self-hosted base map (handoff 61): the Protomaps basemap layers over
// the Market's own extract, all from the panel's origin (`/map-data/`, see src/server/map-data.ts).
// Pure, so it is tested without a browser.
import { layers, namedFlavor } from '@protomaps/basemaps';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

/** What the browser draws under the couriers and pins (src/server/map-data.ts decides it). */
export type BaseMap =
  | { readonly kind: 'style'; readonly url: string }
  | {
      readonly kind: 'self-hosted';
      readonly market: string;
      readonly labels: boolean;
      readonly sprites: boolean;
    };

const ATTRIBUTION =
  '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>';

/**
 * The style for a self-hosted base map. `origin` is the panel's (`location.origin`): the PMTiles
 * protocol needs an absolute URL. Without fonts the label layers are left out (MapLibre cannot draw
 * text without glyphs); without sprites the icons are, so no layer asks for a missing image.
 */
export function selfHostedStyle(
  base: Extract<BaseMap, { kind: 'self-hosted' }>,
  options: { readonly origin: string; readonly dark: boolean; readonly locale: string },
): StyleSpecification {
  const flavor = options.dark ? 'dark' : 'light';
  const lang = new Intl.Locale(options.locale).language;
  const drawn: LayerSpecification[] = [];
  for (const layer of layers('protomaps', namedFlavor(flavor), { lang })) {
    if (layer.type === 'symbol') {
      const layout = { ...layer.layout } as Record<string, unknown>;
      if (!base.sprites) delete layout['icon-image'];
      const hasText = layout['text-field'] !== undefined;
      const hasIcon = layout['icon-image'] !== undefined;
      if ((!base.labels || !hasText) && !hasIcon) continue;
      if (!base.labels) {
        delete layout['text-field'];
        delete layout['text-font'];
      }
      drawn.push({ ...layer, layout });
      continue;
    }
    drawn.push(layer);
  }
  return {
    version: 8,
    ...(base.labels ? { glyphs: `${options.origin}/map-data/fonts/{fontstack}/{range}.pbf` } : {}),
    ...(base.sprites ? { sprite: `${options.origin}/map-data/sprites/${flavor}` } : {}),
    sources: {
      protomaps: {
        type: 'vector',
        url: `pmtiles://${options.origin}/map-data/${base.market}.pmtiles`,
        attribution: ATTRIBUTION,
      },
    },
    layers: drawn,
  };
}

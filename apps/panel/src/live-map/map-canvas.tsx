'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { useLocale } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { GeoPoint } from '../ops/types.ts';
import { selfHostedStyle, type BaseMap } from './base-style.ts';
import { pinPoint, type MapDelivery, type NearbyCourier, type TrailPoint } from './model.ts';

export interface MapCanvasProps {
  readonly baseMap: BaseMap;
  readonly center: GeoPoint;
  readonly zoom: number;
  readonly label: string;
  readonly couriers: readonly NearbyCourier[];
  readonly deliveries: readonly MapDelivery[];
  readonly selectedId: string | null;
  readonly trail: readonly TrailPoint[];
  readonly onSelect?: (deliveryId: string) => void;
  /** The view's center and one corner, after the admin pans or zooms. */
  readonly onView?: (center: GeoPoint, corner: GeoPoint) => void;
  /** Points the first view must show (a delivery's stops and trail); the center otherwise. */
  readonly fit?: readonly GeoPoint[];
  /** The canvas height (Tailwind classes); the live map's by default. */
  readonly sizeClassName?: string;
  /**
   * What each courier dot shows (dispatch board): idle, busy or holding an offer, each its own
   * colour. Without it every courier is the accent colour.
   */
  readonly courierTone?: (courierId: string) => CourierTone;
  /** Lines to draw (the planner's routes), each with its stops in order; `selected` is thicker. */
  readonly routes?: readonly MapRoute[];
  /** Areas to draw (service area boundaries); `editing` shows its corners. */
  readonly areas?: readonly MapArea[];
  /** A click on the map, not on a delivery: drawing a boundary. */
  readonly onMapClick?: (at: GeoPoint) => void;
}

export type CourierTone = 'idle' | 'busy' | 'offered';

export interface MapRoute {
  readonly id: string;
  readonly points: readonly GeoPoint[];
  readonly selected: boolean;
}

export interface MapArea {
  readonly id: string;
  readonly points: readonly GeoPoint[];
  readonly editing: boolean;
}

/** Registered once per page: MapLibre keeps protocols globally. */
let pmtilesAdded = false;

// The GeoJSON shapes the map's sources take, written out so no @types/geojson is needed.
type Geometry =
  | { readonly type: 'Point'; readonly coordinates: [number, number] }
  | { readonly type: 'LineString'; readonly coordinates: [number, number][] }
  | { readonly type: 'Polygon'; readonly coordinates: [number, number][][] };
interface Feature {
  readonly type: 'Feature';
  readonly geometry: Geometry;
  readonly properties: Record<string, string | number | boolean>;
}
const collection = (features: Feature[]) => ({
  type: 'FeatureCollection' as const,
  features,
});
const point = (at: GeoPoint, properties: Record<string, string | number | boolean>): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
  properties,
});

/**
 * A colour of the design tokens (ADR-0033), read from the page so the map follows light and dark
 * mode. The panel stylesheet always defines them; grey only stands in if one is missing.
 */
function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? 'gray' : value;
}

/**
 * The MapLibre map: couriers as dots, delivery pins (red for an exception), the selected
 * delivery's two stops and its trail. MapLibre loads in the browser only, after mount. Nothing
 * here logs or reports a coordinate.
 */
export function MapCanvas(props: MapCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const locale = useLocale();

  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    void Promise.all([import('maplibre-gl'), import('pmtiles')]).then(([maplibre, pmtiles]) => {
      if (cancelled || container.current === null) return;
      const { Map: MapLibre, LngLatBounds, addProtocol, getVersion, setWorkerUrl } = maplibre;
      // Served unchanged by the panel (scripts/copy-maplibre-worker.mjs): same origin, no blob.
      setWorkerUrl(`/maplibre/${getVersion()}/maplibre-gl-worker.mjs`);
      const { baseMap, center, zoom, fit } = latest.current;
      let style: string | StyleSpecification;
      if (baseMap.kind === 'style') {
        style = baseMap.url;
      } else {
        if (!pmtilesAdded) {
          addProtocol('pmtiles', new pmtiles.Protocol().tile);
          pmtilesAdded = true;
        }
        style = selfHostedStyle(baseMap, {
          origin: window.location.origin,
          dark: document.documentElement.dataset['theme'] === 'dark',
          locale,
        });
      }
      const [first, ...others] = fit ?? [];
      const bounds =
        first === undefined
          ? undefined
          : others.reduce(
              (box, at) => box.extend([at.lng, at.lat]),
              new LngLatBounds([first.lng, first.lat], [first.lng, first.lat]),
            );
      created = new MapLibre({
        container: container.current,
        style,
        center: [center.lng, center.lat],
        zoom,
        ...(bounds === undefined ? {} : { bounds, fitBoundsOptions: { padding: 48, maxZoom: 15 } }),
        attributionControl: { compact: true },
      });
      map.current = created;
      const instance = created;
      instance.on('load', () => {
        const accent = token('--color-accent');
        const critical = token('--color-critical-fg');
        const info = token('--color-fg-muted');
        const surface = token('--color-surface');
        const success = token('--color-success-fg');
        const attention = token('--color-attention-fg');
        for (const id of ['areas', 'routes', 'trail', 'stops', 'deliveries', 'couriers']) {
          instance.addSource(id, { type: 'geojson', data: collection([]) });
        }
        instance.addLayer({
          id: 'areas-fill',
          type: 'fill',
          source: 'areas',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': accent, 'fill-opacity': 0.12 },
        });
        instance.addLayer({
          id: 'areas-line',
          type: 'line',
          source: 'areas',
          filter: ['!=', ['geometry-type'], 'Point'],
          paint: { 'line-color': accent, 'line-width': 2 },
        });
        instance.addLayer({
          id: 'areas-corners',
          type: 'circle',
          source: 'areas',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': 5,
            'circle-color': surface,
            'circle-stroke-color': accent,
            'circle-stroke-width': 2,
          },
        });
        instance.addLayer({
          id: 'routes',
          type: 'line',
          source: 'routes',
          paint: {
            'line-color': ['case', ['get', 'selected'], accent, info],
            'line-width': ['case', ['get', 'selected'], 4, 2],
            'line-opacity': ['case', ['get', 'selected'], 0.9, 0.6],
          },
        });
        instance.addLayer({
          id: 'trail',
          type: 'line',
          source: 'trail',
          paint: { 'line-color': accent, 'line-width': 3, 'line-opacity': 0.8 },
        });
        instance.addLayer({
          id: 'stops',
          type: 'circle',
          source: 'stops',
          paint: {
            'circle-radius': 6,
            'circle-color': surface,
            'circle-stroke-color': accent,
            'circle-stroke-width': 3,
          },
        });
        instance.addLayer({
          id: 'deliveries',
          type: 'circle',
          source: 'deliveries',
          paint: {
            'circle-radius': ['case', ['get', 'selected'], 9, 7],
            'circle-color': ['case', ['get', 'exception'], critical, info],
            'circle-stroke-color': surface,
            'circle-stroke-width': 2,
          },
        });
        instance.addLayer({
          id: 'couriers',
          type: 'circle',
          source: 'couriers',
          paint: {
            'circle-radius': 6,
            'circle-color': [
              'match',
              ['get', 'tone'],
              'idle',
              success,
              'busy',
              attention,
              'offered',
              info,
              accent,
            ],
            'circle-stroke-color': surface,
            'circle-stroke-width': 2,
          },
        });
        instance.on('click', (event) => {
          if (latest.current.onMapClick === undefined) return;
          const onPin = instance.queryRenderedFeatures(event.point, { layers: ['deliveries'] });
          if (onPin.length > 0) return;
          latest.current.onMapClick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        });
        instance.on('click', 'deliveries', (event) => {
          const id: unknown = event.features?.[0]?.properties['id'];
          if (typeof id === 'string') latest.current.onSelect?.(id);
        });
        instance.on('mouseenter', 'deliveries', () => {
          instance.getCanvas().style.cursor = 'pointer';
        });
        instance.on('mouseleave', 'deliveries', () => {
          instance.getCanvas().style.cursor = '';
        });
        setReady(true);
      });
      instance.on('moveend', () => {
        const middle = instance.getCenter();
        const corner = instance.getBounds().getNorthEast();
        latest.current.onView?.(
          { lat: middle.lat, lng: middle.lng },
          { lat: corner.lat, lng: corner.lng },
        );
      });
    });
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
    };
  }, [locale]);

  const { couriers, deliveries, selectedId, trail, courierTone, routes, areas, onMapClick } = props;

  useEffect(() => {
    if (!ready) return;
    void map.current?.getSource<GeoJSONSource>('couriers')?.setData(
      collection(
        couriers.map((courier) =>
          point(courier, {
            id: courier.courierId,
            ...(courierTone === undefined ? {} : { tone: courierTone(courier.courierId) }),
          }),
        ),
      ),
    );
  }, [ready, couriers, courierTone]);

  useEffect(() => {
    if (!ready) return;
    void map.current?.getSource<GeoJSONSource>('routes')?.setData(
      collection(
        (routes ?? [])
          .filter((route) => route.points.length >= 2)
          .map((route) => ({
            type: 'Feature' as const,
            geometry: {
              type: 'LineString' as const,
              coordinates: route.points.map((at): [number, number] => [at.lng, at.lat]),
            },
            properties: { id: route.id, selected: route.selected },
          })),
      ),
    );
  }, [ready, routes]);

  useEffect(() => {
    if (!ready) return;
    const features: Feature[] = [];
    for (const area of areas ?? []) {
      const ring = area.points.map((at): [number, number] => [at.lng, at.lat]);
      if (ring.length >= 3) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!]] },
          properties: { id: area.id },
        });
      } else if (ring.length === 2) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: ring },
          properties: { id: area.id },
        });
      }
      if (area.editing) for (const at of area.points) features.push(point(at, { id: area.id }));
    }
    void map.current?.getSource<GeoJSONSource>('areas')?.setData(collection(features));
  }, [ready, areas]);

  useEffect(() => {
    if (!ready || map.current === null) return;
    map.current.getCanvas().style.cursor = onMapClick === undefined ? '' : 'crosshair';
  }, [ready, onMapClick]);

  useEffect(() => {
    if (!ready) return;
    const pins: Feature[] = [];
    for (const delivery of deliveries) {
      const at = pinPoint(delivery);
      if (at === null) continue;
      pins.push(
        point(at, {
          id: delivery.id,
          exception: delivery.exception !== null,
          selected: delivery.id === selectedId,
        }),
      );
    }
    void map.current?.getSource<GeoJSONSource>('deliveries')?.setData(collection(pins));
    const selected = deliveries.find((delivery) => delivery.id === selectedId);
    const stops = [selected?.pickup, selected?.dropoff].filter(
      (stop): stop is GeoPoint => stop !== null && stop !== undefined,
    );
    void map.current
      ?.getSource<GeoJSONSource>('stops')
      ?.setData(collection(stops.map((stop) => point(stop, {}))));
  }, [ready, deliveries, selectedId]);

  useEffect(() => {
    if (!ready) return;
    const line: Feature[] =
      trail.length < 2
        ? []
        : [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: trail.map((crumb) => [crumb.lng, crumb.lat]),
              },
              properties: {},
            },
          ];
    void map.current?.getSource<GeoJSONSource>('trail')?.setData(collection(line));
  }, [ready, trail]);

  return (
    <div
      ref={container}
      role="region"
      aria-label={props.label}
      className={`${props.sizeClassName ?? 'h-[60vh] min-h-80'} w-full overflow-hidden rounded-lg border border-line bg-muted`}
    />
  );
}

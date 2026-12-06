'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

export interface CourierMapProps {
  readonly styleUrl: string;
  readonly zoom: number;
  readonly label: string;
  /** The courier's rounded position (about 11 m), from pickup until drop-off only. */
  readonly courier: { readonly lat: number; readonly lng: number };
}

const pointOf = (at: { lat: number; lng: number }) => ({
  type: 'FeatureCollection' as const,
  features: [
    {
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [at.lng, at.lat] as [number, number] },
      properties: {},
    },
  ],
});

/** A design token's colour, so the dot follows light and dark mode. */
function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? 'gray' : value;
}

/**
 * The courier's dot on a MapLibre map, following it as it moves. The recipient's own address is
 * never drawn: the page knows only the courier's rounded position. Loaded in the browser only.
 */
export function CourierMap({ styleUrl, zoom, label, courier }: CourierMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const first = useRef(courier);

  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    void import('maplibre-gl').then(({ Map: MapLibre, getVersion, setWorkerUrl }) => {
      if (cancelled || container.current === null) return;
      // Served unchanged by this app (scripts/copy-maplibre-worker.mjs): same origin, no blob.
      setWorkerUrl(`/maplibre/${getVersion()}/maplibre-gl-worker.mjs`);
      created = new MapLibre({
        container: container.current,
        style: styleUrl,
        center: [first.current.lng, first.current.lat],
        zoom,
        attributionControl: { compact: true },
        cooperativeGestures: true,
      });
      map.current = created;
      const instance = created;
      instance.on('load', () => {
        instance.addSource('courier', { type: 'geojson', data: pointOf(first.current) });
        instance.addLayer({
          id: 'courier',
          type: 'circle',
          source: 'courier',
          paint: {
            'circle-radius': 9,
            'circle-color': token('--color-accent'),
            'circle-stroke-color': token('--color-surface'),
            'circle-stroke-width': 3,
          },
        });
        setReady(true);
      });
    });
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
    };
  }, [styleUrl, zoom]);

  useEffect(() => {
    if (!ready || map.current === null) return;
    void map.current.getSource<GeoJSONSource>('courier')?.setData(pointOf(courier));
    map.current.easeTo({ center: [courier.lng, courier.lat], duration: 800 });
  }, [ready, courier]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={label}
      className="h-64 w-full overflow-hidden rounded-lg border border-line md:h-80"
    />
  );
}

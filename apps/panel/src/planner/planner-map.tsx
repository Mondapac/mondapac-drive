'use client';

import { Select } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { BaseMap } from '../live-map/base-style.ts';
import { MapCanvas } from '../live-map/map-canvas.tsx';
import { lineOf, type MapDelivery, type MapLine } from '../live-map/model.ts';
import type { GeoPoint } from '../ops/types.ts';
import { linePath, routeLine, type PlannerWindow } from './model.ts';

/**
 * Each route's line from the API (package 81), asked once the map opens: along the roads where
 * the Market draws them, else straight. A route whose line is not (yet) known joins its stops.
 */
function useRouteLines(window: PlannerWindow, open: boolean): ReadonlyMap<string, MapLine> {
  const [lines, setLines] = useState<ReadonlyMap<string, MapLine>>(new Map());
  // A route's stops and order are in its key: a change asks again.
  const routesNow = useRef(window.routes);
  routesNow.current = window.routes;
  const keys = window.routes
    .map((route) => `${route.id}:${route.visits.map((v) => v.deliveryId + v.kind).join(',')}`)
    .join('|');
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all(
      routesNow.current.map(async (route) => {
        const result = await callApi<unknown>('GET', linePath(route.id));
        return [route.id, result.ok ? lineOf(result.body) : null] as const;
      }),
    ).then((answers) => {
      if (cancelled) return;
      const found = new Map<string, MapLine>();
      for (const [id, line] of answers) if (line !== null) found.set(id, line);
      setLines(found);
    });
    return () => {
      cancelled = true;
    };
    // `keys` stands for the routes' ids and visits.
  }, [open, keys]);
  return lines;
}

export interface PlannerMapConfig {
  readonly baseMap: BaseMap;
  readonly center: GeoPoint;
  readonly zoom: number;
}

/**
 * One window's routes on the map (handoff 65 follow-up): each route as a line through its stops
 * in visiting order, the chosen one thicker, and the window's unplanned drop-offs as pins.
 * Opened on demand, so a day with many windows loads one map at a time.
 */
export function PlannerMap({
  window,
  name,
  map,
}: {
  readonly window: PlannerWindow;
  readonly name: string;
  readonly map: PlannerMapConfig;
}) {
  const t = useTranslations('planner.map');
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState('');
  const lines = useRouteLines(window, open);
  const routes = useMemo(
    () =>
      window.routes.map((route) => ({
        id: route.id,
        points: lines.get(route.id)?.points ?? routeLine(route),
        selected: route.id === chosen,
      })),
    [window.routes, chosen, lines],
  );
  const straight = [...lines.values()].some((line) => line.source === 'straight');
  const pins = useMemo<readonly MapDelivery[]>(
    () =>
      window.unplanned.map((parcel) => ({
        id: parcel.deliveryId,
        reference: parcel.deliveryId,
        // Pinned at the drop-off, the point the planner orders by.
        status: 'PICKED_UP' as const,
        temperature: parcel.temperature,
        courierId: null,
        pickup: parcel.pickup,
        dropoff: parcel.dropoff,
        exception: null,
      })),
    [window.unplanned],
  );
  const fit = useMemo(
    () => [...routes.flatMap((route) => route.points), ...window.unplanned.map((p) => p.dropoff)],
    [routes, window.unplanned],
  );
  return (
    <details
      className="rounded-lg border border-line bg-surface p-3"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex min-h-12 cursor-pointer items-center font-medium">
        {t('show', { window: name })}
      </summary>
      {open ? (
        <div className="mt-3 flex flex-col gap-3">
          {window.routes.length === 0 ? null : (
            <Select
              label={t('highlight')}
              value={chosen}
              onChange={(event) => setChosen(event.target.value)}
              options={[
                { value: '', label: t('all') },
                ...window.routes.map((route, index) => ({
                  value: route.id,
                  label: t('route', { position: index + 1, stops: route.stops.length }),
                })),
              ]}
            />
          )}
          <MapCanvas
            baseMap={map.baseMap}
            center={map.center}
            zoom={map.zoom}
            label={t('label', { window: name })}
            couriers={[]}
            deliveries={pins}
            selectedId={null}
            trail={[]}
            routes={routes}
            {...(fit.length === 0 ? {} : { fit })}
            sizeClassName="h-[50vh] min-h-72"
          />
          <p className="text-sm text-fg-muted">{t('help')}</p>
          {straight ? <p className="text-sm text-fg-muted">{t('straight')}</p> : null}
        </div>
      ) : null}
    </details>
  );
}

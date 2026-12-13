'use client';

import { Select } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { BaseMap } from '../live-map/base-style.ts';
import { MapCanvas } from '../live-map/map-canvas.tsx';
import type { MapDelivery } from '../live-map/model.ts';
import type { GeoPoint } from '../ops/types.ts';
import { routeLine, type PlannerWindow } from './model.ts';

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
  const routes = useMemo(
    () =>
      window.routes.map((route) => ({
        id: route.id,
        points: routeLine(route),
        selected: route.id === chosen,
      })),
    [window.routes, chosen],
  );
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
        </div>
      ) : null}
    </details>
  );
}

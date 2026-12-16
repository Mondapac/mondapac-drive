'use client';

import type { GeoPoint } from '../ops/types.ts';
import type { BaseMap } from './base-style.ts';
import { MapCanvas } from './map-canvas.tsx';
import type { MapDelivery, MapLine, TrailPoint } from './model.ts';

/**
 * One delivery on the base map (handoff 61): its pickup and drop-off, the line between them
 * (package 81: along the roads, or straight with a note) and the courier's trail, framed so all
 * of them show. Read only: no stream, no selection.
 */
export function DeliveryMap({
  baseMap,
  delivery,
  trail,
  label,
  line,
  straightNote,
}: {
  readonly baseMap: BaseMap;
  readonly delivery: MapDelivery;
  readonly trail: readonly TrailPoint[];
  readonly label: string;
  /** Pickup to drop-off, along the roads or straight (package 81); none draws no line. */
  readonly line?: MapLine | null;
  /** Shown under the map when the line is straight. */
  readonly straightNote?: string;
}) {
  const fit: GeoPoint[] = [
    ...[delivery.pickup, delivery.dropoff].filter((at): at is GeoPoint => at !== null),
    ...trail,
  ];
  const center = fit[0] ?? { lat: 0, lng: 0 };
  const routes =
    line === undefined || line === null || line.points.length < 2
      ? undefined
      : [{ id: delivery.id, points: line.points, selected: false }];
  return (
    <div className="flex flex-col gap-2">
      <MapCanvas
        baseMap={baseMap}
        center={center}
        zoom={13}
        fit={fit}
        label={label}
        couriers={[]}
        deliveries={[delivery]}
        selectedId={delivery.id}
        trail={trail}
        {...(routes === undefined ? {} : { routes })}
        sizeClassName="h-80"
      />
      {line?.source === 'straight' && straightNote !== undefined ? (
        <p className="text-sm text-fg-muted">{straightNote}</p>
      ) : null}
    </div>
  );
}

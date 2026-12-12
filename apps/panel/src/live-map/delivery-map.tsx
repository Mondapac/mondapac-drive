'use client';

import type { GeoPoint } from '../ops/types.ts';
import type { BaseMap } from './base-style.ts';
import { MapCanvas } from './map-canvas.tsx';
import type { MapDelivery, TrailPoint } from './model.ts';

/**
 * One delivery on the base map (handoff 61): its pickup and drop-off and the courier's trail,
 * framed so all of them show. Read only: no stream, no selection.
 */
export function DeliveryMap({
  baseMap,
  delivery,
  trail,
  label,
}: {
  readonly baseMap: BaseMap;
  readonly delivery: MapDelivery;
  readonly trail: readonly TrailPoint[];
  readonly label: string;
}) {
  const fit: GeoPoint[] = [
    ...[delivery.pickup, delivery.dropoff].filter((at): at is GeoPoint => at !== null),
    ...trail,
  ];
  const center = fit[0] ?? { lat: 0, lng: 0 };
  return (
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
      sizeClassName="h-80"
    />
  );
}

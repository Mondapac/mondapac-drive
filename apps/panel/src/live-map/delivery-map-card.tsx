import { Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import type { Delivery } from '../ops/types.ts';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { mapConfig } from '../server/map-config.ts';
import { baseMapFor } from '../server/map-data.ts';
import { serverGet } from '../server/server-fetch.ts';
import { DeliveryMap } from './delivery-map.tsx';
import { lineOf, roundPoint, type TrailPoint } from './model.ts';

/**
 * The delivery detail's map card (handoff 61): pickup, drop-off, the line between them along the
 * roads where the Market draws them (package 81) and, where the session may read
 * it (`tracking.map.view`), the courier's trail. Nothing is shown when the panel has no base map;
 * the stops are on the page as text anyway. Points cross to the browser rounded to 4 decimals.
 */
export async function DeliveryMapCard({ delivery }: { readonly delivery: Delivery }) {
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const baseMap = baseMapFor(mapConfig(), host?.marketId);
  if (baseMap === null) return null;
  const t = await getTranslations();
  // Any refusal (no tracking permission, no trail yet) leaves the stops alone on the map.
  const read = await serverGet<{ readonly points: readonly TrailPoint[] }>(
    `tracking/admin/deliveries/${delivery.id}/trail`,
  );
  const trail =
    read.kind === 'ok'
      ? read.body.points.map((crumb) => ({ ...roundPoint(crumb), recordedAt: crumb.recordedAt }))
      : [];
  // The pickup to drop-off line (package 81); a refusal or an outage draws no line.
  const lineRead = await serverGet<unknown>(`delivery/admin/deliveries/${delivery.id}/line`);
  const line = lineRead.kind === 'ok' ? lineOf(lineRead.body) : null;
  return (
    <Card title={t('deliveries.detail.map-title')}>
      <DeliveryMap
        baseMap={baseMap}
        label={t('deliveries.detail.map-label')}
        line={line}
        straightNote={t('deliveries.detail.map-straight')}
        trail={trail}
        delivery={{
          id: delivery.id,
          reference: delivery.externalReference,
          status: delivery.status,
          temperature: delivery.parcel.temperature,
          courierId: delivery.courierId ?? null,
          pickup: roundPoint(delivery.pickup.point),
          dropoff: roundPoint(delivery.dropoff.point),
          exception: null,
        }}
      />
    </Card>
  );
}

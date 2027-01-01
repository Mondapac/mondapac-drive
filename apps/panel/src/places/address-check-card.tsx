import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { AddressCheckView } from './address-check.tsx';
import { PLACE_KEYS, type DeliveryChecks } from './types.ts';

/** The delivery page's "Address check" card; nothing without `places.place.view`. */
export async function AddressCheckCard({
  deliveryId,
  keys,
  zone,
}: {
  readonly deliveryId: string;
  readonly keys: ReadonlySet<string>;
  readonly zone: string;
}) {
  if (!keys.has(PLACE_KEYS.view)) return null;
  const read = await serverGet<DeliveryChecks>(`places/admin/deliveries/${deliveryId}`, {
    timeoutMs: 2500,
  });
  return <AddressCheckView checks={read.kind === 'ok' ? read.body : null} zone={zone} />;
}

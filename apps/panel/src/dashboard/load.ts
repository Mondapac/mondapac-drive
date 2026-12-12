import 'server-only';
import { headers } from 'next/headers';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { mapConfig } from '../server/map-config.ts';
import { serverGet } from '../server/server-fetch.ts';
import type { Overview, Range } from './overview.ts';

export type Loaded<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not-allowed' };

/** The figures of a range (`delivery.delivery.view`). */
export async function loadOverview(
  keys: ReadonlySet<string>,
  range: Range,
): Promise<Loaded<Overview>> {
  if (!keys.has('delivery.delivery.view')) return { kind: 'not-allowed' };
  const result = await serverGet<Overview>(`delivery/admin/overview?range=${range}`);
  if (result.kind === 'ok') return { kind: 'ok', value: result.body };
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  return { kind: 'failed' };
}

/** The live map's widest circle and its most couriers (the Market's `tracking.nearestCouriers`). */
const ONLINE_RADIUS_M = 20_000;
export const ONLINE_LIMIT = 50;

/**
 * Couriers with a fresh position around the Market's map centre (`tracking.map.view`): the
 * "online" figure. At most `ONLINE_LIMIT`, so a full answer reads as "50+".
 */
export async function loadOnlineCouriers(
  keys: ReadonlySet<string>,
): Promise<Loaded<{ readonly count: number; readonly capped: boolean }>> {
  if (!keys.has('tracking.map.view')) return { kind: 'not-allowed' };
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const center = host === undefined ? undefined : mapConfig().centers[host.marketId];
  if (center === undefined) return { kind: 'failed' };
  const result = await serverGet<{ readonly couriers: readonly unknown[] }>(
    `tracking/admin/couriers/nearest?lat=${center.lat}&lng=${center.lng}&radiusM=${ONLINE_RADIUS_M}&limit=${ONLINE_LIMIT}`,
  );
  if (result.kind === 'ok') {
    const count = result.body.couriers.length;
    return { kind: 'ok', value: { count, capped: count >= ONLINE_LIMIT } };
  }
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  return { kind: 'failed' };
}

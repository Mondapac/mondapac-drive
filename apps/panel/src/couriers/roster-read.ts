import 'server-only';
import { headers } from 'next/headers';
import type { GeoPoint } from '../ops/types.ts';
import { UUID } from '../ops/types.ts';
import type { CourierListPage, CourierSummary } from '../fleet/types.ts';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { mapConfig } from '../server/map-config.ts';
import { serverGet } from '../server/server-fetch.ts';
import { ageSeconds } from './presence.ts';
import type { PingRow } from './types.ts';

/** Pages of 100 read at most for the tab counts and the documents tab (500 couriers). */
const SAMPLE_PAGES = 5;
/** Wide enough to cover a Market's service area; the API caps it again by its settings. */
const PING_RADIUS_M = 100_000;
const PING_LIMIT = 200;

export interface FleetSample {
  readonly rows: readonly CourierSummary[];
  /** True when the whole fleet was read; counts are shown only then. */
  readonly complete: boolean;
  readonly ok: boolean;
}

/** The first pages of the fleet list, for tab counts, area names and the documents tab. */
export async function readFleetSample(): Promise<FleetSample> {
  const rows: CourierSummary[] = [];
  let after: string | null = null;
  for (let page = 0; page < SAMPLE_PAGES; page += 1) {
    const query: string = after === null ? '' : `&after=${after}`;
    const answer = await serverGet<CourierListPage>(`fleet/admin/couriers?limit=100${query}`);
    if (answer.kind !== 'ok') return { rows, complete: false, ok: page > 0 };
    rows.push(...answer.body.items);
    after = answer.body.next;
    if (after === null || !UUID.test(after)) return { rows, complete: after === null, ok: true };
  }
  return { rows, complete: false, ok: true };
}

/** The Market's map centre for the host of this request, or undefined. */
async function marketCentre(): Promise<GeoPoint | undefined> {
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  return host === undefined ? undefined : mapConfig().centers[host.marketId];
}

/**
 * Seconds since each courier's last ping, by identity account id: the tracking API's couriers
 * near the Market's centre with a wide radius (fleet stores no position). Null when the session
 * lacks `tracking.map.view`, the Market has no centre or the read fails; the column is then
 * hidden, never shown as "unknown" for everyone.
 */
export async function readPingAges(
  keys: ReadonlySet<string>,
  nowMs: number,
): Promise<ReadonlyMap<string, number> | null> {
  if (!keys.has('tracking.map.view')) return null;
  const centre = await marketCentre();
  if (centre === undefined) return null;
  const query = new URLSearchParams({
    lat: centre.lat.toFixed(4),
    lng: centre.lng.toFixed(4),
    radiusM: String(PING_RADIUS_M),
    limit: String(PING_LIMIT),
  });
  const answer = await serverGet<{ readonly couriers: readonly PingRow[] }>(
    `tracking/admin/couriers/nearest?${query.toString()}`,
  );
  if (answer.kind !== 'ok') return null;
  const ages = new Map<string, number>();
  for (const courier of answer.body.couriers) {
    const age = ageSeconds(courier.recordedAt, nowMs);
    if (age !== null) ages.set(courier.courierId, age);
  }
  return ages;
}

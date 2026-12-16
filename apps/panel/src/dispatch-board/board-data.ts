import 'server-only';
import { serverGet, type ServerGet } from '../server/server-fetch.ts';
import type { Delivery, DeliveryPage, DeliverySummary, GeoPoint } from '../ops/types.ts';
import { UUID } from '../ops/types.ts';
import { roundPoint } from '../live-map/model.ts';
import {
  BOARD_DELIVERY_STATUSES,
  boardRows,
  type BoardAnswer,
  type BoardPause,
  type BoardRow,
} from './model.ts';

/** Pages of 100 deliveries the board reads at most on one refresh. */
const MAX_PAGES = 3;
/** Delivery details read at most on one refresh, for drop-off points not yet known. */
const MAX_DETAIL_READS = 30;
const DETAIL_BATCH = 10;
/** Drop-off points kept between refreshes: a delivery's stops never move once booked. */
const MAX_CACHED_POINTS = 3000;

/**
 * Drop-off points by delivery id, rounded to 4 decimals (about 11 m), held only in the panel
 * server's memory so a refresh every few seconds does not read every delivery's detail again.
 * Only the point is kept; the detail's address and contact never leave this module.
 */
const dropoffs = new Map<string, GeoPoint>();

function remember(id: string, point: GeoPoint): void {
  if (dropoffs.size >= MAX_CACHED_POINTS) {
    const oldest = dropoffs.keys().next().value;
    if (oldest !== undefined) dropoffs.delete(oldest);
  }
  dropoffs.set(id, roundPoint(point));
}

async function allOpenDeliveries(): Promise<ServerGet<readonly DeliverySummary[]>> {
  const rows: DeliverySummary[] = [];
  let before: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const cursor: string = before === null ? '' : `&before=${encodeURIComponent(before)}`;
    const answer = await serverGet<DeliveryPage>(
      `delivery/admin/deliveries?status=${BOARD_DELIVERY_STATUSES.join(',')}&limit=100${cursor}`,
    );
    if (answer.kind !== 'ok') return page === 0 ? answer : { kind: 'ok', body: rows };
    rows.push(...answer.body.items);
    before = answer.body.next;
    if (before === null) break;
  }
  return { kind: 'ok', body: rows };
}

async function dropoffPoints(
  deliveries: readonly DeliverySummary[],
): Promise<ReadonlyMap<string, GeoPoint>> {
  const missing = deliveries
    .filter((row) => row.dropoffPoint === undefined && !dropoffs.has(row.id) && UUID.test(row.id))
    .map((row) => row.id)
    .slice(0, MAX_DETAIL_READS);
  for (let start = 0; start < missing.length; start += DETAIL_BATCH) {
    const batch = missing.slice(start, start + DETAIL_BATCH);
    const details = await Promise.all(
      batch.map((id) => serverGet<Delivery>(`delivery/admin/deliveries/${id}`)),
    );
    details.forEach((answer, index) => {
      if (answer.kind === 'ok') remember(batch[index] as string, answer.body.dropoff.point);
    });
  }
  const points = new Map<string, GeoPoint>();
  for (const row of deliveries) {
    const point = dropoffs.get(row.id);
    if (point !== undefined) points.set(row.id, point);
  }
  return points;
}

export type BoardRead =
  | {
      readonly kind: 'ok';
      readonly rows: readonly BoardRow[];
      readonly settings: BoardAnswer['settings'];
      readonly pauses: readonly BoardPause[];
      readonly truncated: boolean;
    }
  | Exclude<ServerGet<never>, { kind: 'ok' }>;

/** The board's rows: the open deliveries joined with dispatch's open jobs. */
export async function readBoard(): Promise<BoardRead> {
  const [deliveries, board] = await Promise.all([
    allOpenDeliveries(),
    serverGet<BoardAnswer>('dispatch/admin/board'),
  ]);
  if (deliveries.kind !== 'ok') return deliveries;
  if (board.kind !== 'ok') return board;
  const points = await dropoffPoints(deliveries.body);
  return {
    kind: 'ok',
    rows: boardRows(deliveries.body, board.body, points),
    settings: board.body.settings,
    pauses: board.body.pauses ?? [],
    truncated: board.body.truncated || deliveries.body.length >= MAX_PAGES * 100,
  };
}

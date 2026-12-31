import { Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryHistoryEntry } from './delivery';
import type { DeliveryStatus } from './delivery-status';
import { DeliveryDomainError } from './errors';
import { waitingSecondsOf } from './waiting-time';

// The sellers of the marketplace (package 67): the pickup points a parcel comes from. A seller
// is the pickup contact of a booking; its key is that name trimmed and in lower case. Pure
// functions over the bookings the reader loads: grouping, the failure rate, late pickups, the
// per-day series, and the ops profile's text and version rules.

/** The ranges the sellers list and detail read, in days (today included, in the Market's zone). */
export const SELLER_RANGES = [7, 30, 90] as const;
export type SellerRange = (typeof SELLER_RANGES)[number];
export const DEFAULT_SELLER_RANGE: SellerRange = 30;

/** The most bookings one read loads; past it the answer says `truncated`. */
export const SELLER_ROW_CAP = 10_000;
/** The most sellers the list answers. */
export const MAX_SELLER_ROWS = 500;
/** The late pickups the detail lists, newest first. */
export const MAX_LATE_PICKUPS = 20;
/** The longest seller key (the pickup contact's name is at most 120 characters). */
export const MAX_SELLER_KEY = 120;

/** The statuses of a delivery that did not reach the recipient (the parcel is, or was, coming back). */
const FAILED: readonly DeliveryStatus[] = ['DELIVERY_FAILED', 'RETURNING', 'RETURNED'];

/** The seller key of a pickup contact name: trimmed, lower case. Empty when the name is blank. */
export function sellerKeyOf(contactName: string): string {
  return contactName.trim().toLowerCase();
}

/** One booking as the seller read model needs it. */
export interface SellerBooking {
  readonly deliveryId: string;
  readonly number: number | null;
  readonly externalReference: string;
  readonly status: DeliveryStatus;
  readonly createdAt: Temporal.Instant;
  /** The pickup contact as booked. */
  readonly contactName: string;
  readonly pickupAddress: string;
  readonly pickupSuburb: string | null;
  readonly pickupPostcode: string;
  readonly history: readonly DeliveryHistoryEntry[];
  /** Package 101: the prep minutes promised at booking, or null. Absent reads as null. */
  readonly prepMinutes?: number | null;
  /** When the seller said the order is ready (package 101), or null. */
  readonly readyAt?: Temporal.Instant | null;
  /** Whether the courier's reading at the pickup was over the cold-chain limit (package 101). */
  readonly pickupColdBreach?: boolean;
}

export interface SellerRow {
  readonly sellerKey: string;
  readonly name: string;
  readonly pickupAddress: string;
  readonly pickupSuburb: string | null;
  readonly pickupPostcode: string;
  readonly deliveries: number;
  readonly delivered: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly failureRatePercent: number;
  readonly latePickups: number;
  readonly lastBookedAt: Temporal.Instant;
}

export interface LatePickup {
  readonly deliveryId: string;
  readonly number: number | null;
  readonly externalReference: string;
  readonly waitedMinutes: number;
  /** When the courier reached the pickup. */
  readonly at: Temporal.Instant;
}

export interface SellerDay {
  /** `YYYY-MM-DD` in the Market's zone. */
  readonly day: string;
  readonly deliveries: number;
  readonly failed: number;
  readonly latePickups: number;
}

/** failed / (delivered + failed) as a whole percent, half up; 0 when neither happened. */
export function failureRatePercent(delivered: number, failed: number): number {
  const decided = delivered + failed;
  if (decided === 0) return 0;
  return Math.floor((failed * 200 + decided) / (decided * 2));
}

/**
 * The seconds the courier waited at the pickup, from the delivery's history (the courier
 * assigned now: an assignment starts the count again), counting an open stay up to `now`.
 */
export function pickupWaitSeconds(booking: SellerBooking, now: Temporal.Instant): number {
  return waitingSecondsOf(booking.history, now).pickup;
}

/** A pickup is late when the courier waited longer than `thresholdMinutes` at it. */
export function isLatePickup(waitedSeconds: number, thresholdMinutes: number): boolean {
  return waitedSeconds > thresholdMinutes * 60;
}

/** When the courier reached the pickup (the last arrival), if they did. */
function arrivedAtPickup(booking: SellerBooking): Temporal.Instant | undefined {
  return booking.history.filter((entry) => entry.type === 'arrived_at_pickup').at(-1)?.at;
}

/** The late pickups among the bookings, newest arrival first. */
export function latePickupsOf(
  bookings: readonly SellerBooking[],
  thresholdMinutes: number,
  now: Temporal.Instant,
): LatePickup[] {
  const late: LatePickup[] = [];
  for (const booking of bookings) {
    const waited = pickupWaitSeconds(booking, now);
    if (!isLatePickup(waited, thresholdMinutes)) continue;
    late.push({
      deliveryId: booking.deliveryId,
      number: booking.number,
      externalReference: booking.externalReference,
      waitedMinutes: Math.ceil(waited / 60),
      at: arrivedAtPickup(booking) ?? booking.createdAt,
    });
  }
  return late.sort((a, b) => Temporal.Instant.compare(b.at, a.at));
}

function rowOf(
  sellerKey: string,
  bookings: readonly SellerBooking[],
  thresholdMinutes: number,
  now: Temporal.Instant,
): SellerRow {
  // The latest booking names the seller and its pickup address.
  const latest = bookings.reduce((a, b) =>
    Temporal.Instant.compare(b.createdAt, a.createdAt) > 0 ? b : a,
  );
  const delivered = bookings.filter((b) => b.status === 'DELIVERED').length;
  const failed = bookings.filter((b) => FAILED.includes(b.status)).length;
  return {
    sellerKey,
    name: latest.contactName.trim(),
    pickupAddress: latest.pickupAddress,
    pickupSuburb: latest.pickupSuburb,
    pickupPostcode: latest.pickupPostcode,
    deliveries: bookings.length,
    delivered,
    failed,
    cancelled: bookings.filter((b) => b.status === 'CANCELLED').length,
    failureRatePercent: failureRatePercent(delivered, failed),
    latePickups: latePickupsOf(bookings, thresholdMinutes, now).length,
    lastBookedAt: latest.createdAt,
  };
}

/** The bookings grouped by seller key; a blank pickup name belongs to no seller. */
export function groupBySeller(
  bookings: readonly SellerBooking[],
): ReadonlyMap<string, SellerBooking[]> {
  const groups = new Map<string, SellerBooking[]>();
  for (const booking of bookings) {
    const key = sellerKeyOf(booking.contactName);
    if (key === '' || key.length > MAX_SELLER_KEY) continue;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [booking]);
    else group.push(booking);
  }
  return groups;
}

/**
 * The sellers of the bookings, busiest first (deliveries, then name), at most
 * {@link MAX_SELLER_ROWS}; `query` (lower case) keeps the sellers whose key contains it.
 */
export function sellerRows(
  bookings: readonly SellerBooking[],
  query: string | undefined,
  thresholdMinutes: number,
  now: Temporal.Instant,
): SellerRow[] {
  const rows: SellerRow[] = [];
  for (const [key, group] of groupBySeller(bookings)) {
    if (query !== undefined && query !== '' && !key.includes(query)) continue;
    rows.push(rowOf(key, group, thresholdMinutes, now));
  }
  return rows
    .sort(
      (a, b) =>
        b.deliveries - a.deliveries ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : a.sellerKey < b.sellerKey ? -1 : 1),
    )
    .slice(0, MAX_SELLER_ROWS);
}

/** One seller's row over its bookings of the window; undefined when it has none. */
export function sellerRow(
  sellerKey: string,
  bookings: readonly SellerBooking[],
  thresholdMinutes: number,
  now: Temporal.Instant,
): SellerRow | undefined {
  const own = bookings.filter((b) => sellerKeyOf(b.contactName) === sellerKey);
  return own.length === 0 ? undefined : rowOf(sellerKey, own, thresholdMinutes, now);
}

/** The first instant a read of `days` days covers: the start of the day `days - 1` days ago. */
export function sellerWindowStart(
  days: SellerRange,
  now: Temporal.Instant,
  timezone: string,
): Temporal.Instant {
  return now
    .toZonedDateTimeISO(timezone)
    .startOfDay()
    .subtract({ days: days - 1 })
    .toInstant();
}

/** The per-day series of one seller's bookings, oldest day first, every day of the range present. */
export function sellerDays(
  bookings: readonly SellerBooking[],
  days: SellerRange,
  thresholdMinutes: number,
  now: Temporal.Instant,
  timezone: string,
): SellerDay[] {
  const today = now.toZonedDateTimeISO(timezone).toPlainDate();
  const series = new Map<string, { deliveries: number; failed: number; latePickups: number }>();
  for (let offset = days - 1; offset >= 0; offset--) {
    series.set(today.subtract({ days: offset }).toString(), {
      deliveries: 0,
      failed: 0,
      latePickups: 0,
    });
  }
  for (const booking of bookings) {
    const bucket = series.get(
      booking.createdAt.toZonedDateTimeISO(timezone).toPlainDate().toString(),
    );
    if (bucket === undefined) continue;
    bucket.deliveries += 1;
    if (FAILED.includes(booking.status)) bucket.failed += 1;
    if (isLatePickup(pickupWaitSeconds(booking, now), thresholdMinutes)) bucket.latePickups += 1;
  }
  return [...series].map(([day, counts]) => ({ day, ...counts }));
}

// ---------------------------------------------------------------------------------------------
// The ops profile

export const MAX_HOURS_LENGTH = 200;
export const MAX_HANDOVER_NOTES_LENGTH = 1000;

/** What operations keep about a seller. */
export interface SellerProfile {
  readonly hours: string | null;
  readonly handoverNotes: string | null;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: string;
  readonly version: number;
}

/** A profile text: trimmed, blank means none. */
export function profileText(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text === '' ? null : text;
}

/**
 * The version rule of a save: creating needs `expectedVersion` 0, changing needs the stored
 * version. Anything else is `seller.version-conflict`.
 */
export function assertProfileVersion(
  stored: Pick<SellerProfile, 'version'> | undefined,
  expectedVersion: number,
): void {
  if ((stored?.version ?? 0) !== expectedVersion) {
    throw new DeliveryDomainError(
      'seller.version-conflict',
      'The seller profile changed meanwhile; read it again',
    );
  }
}

import { Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryStatus } from './delivery-status';
import type { DeliveryMode } from './schedule';

// The operations dashboard's figures (package 72): what the Market's deliveries did in a period
// against the period before it, by hour or by day in the Market's time zone. Pure: the use case
// reads the rows and the Clock, this file only counts. Nothing here names a Market.

export const OVERVIEW_RANGES = ['today', '7d', '30d'] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

/** The days the on-time chart covers at least (the "today" view still shows two weeks). */
export const ON_TIME_MIN_DAYS = 14;
/** Rows in the sellers and suburbs tables. */
export const OVERVIEW_TOP = 5;

/** One delivery as the dashboard needs it: no address, no contact but the pickup's name. */
export interface OverviewDelivery {
  readonly createdAt: Temporal.Instant;
  readonly mode: DeliveryMode;
  readonly windowEnd: Temporal.Instant | null;
  readonly status: DeliveryStatus;
  readonly serviceAreaCode: string;
  /** The pickup's contact name: a marketplace seller (handoff 67). */
  readonly sellerName: string;
  readonly dropoffSuburb: string | null;
  readonly coldBreach: boolean;
  /** The booked price, minor units of the Market's currency. */
  readonly totalMinor: number;
  readonly dispatchOpenedAt: Temporal.Instant | null;
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  readonly failedAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
}

export interface ServiceLevel {
  readonly onDemandMinutes: number;
  readonly onTimeTargetPercent: number;
}

export interface OverviewPeriod {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The period compared against: the same length just before (today: the same weekday a week ago). */
  readonly previousFrom: Temporal.Instant;
  readonly previousTo: Temporal.Instant;
  /** Hours of the local day for "today", local days otherwise. */
  readonly bucket: 'hour' | 'day';
  readonly buckets: number;
}

const DAY_HOURS = 24;
const RANGE_DAYS: Readonly<Record<Exclude<OverviewRange, 'today'>, number>> = {
  '7d': 7,
  '30d': 30,
};

const startOfDay = (at: Temporal.Instant, zone: string): Temporal.ZonedDateTime =>
  at.toZonedDateTimeISO(zone).startOfDay();

/** The period of a range at `now`, in the Market's zone. */
export function overviewPeriod(
  range: OverviewRange,
  now: Temporal.Instant,
  zone: string,
): OverviewPeriod {
  const today = startOfDay(now, zone);
  if (range === 'today') {
    const weekAgo = today.subtract({ days: 7 });
    return {
      from: today.toInstant(),
      to: now,
      previousFrom: weekAgo.toInstant(),
      // The same time of day a week ago, so a morning is not compared with a whole day.
      previousTo: now.toZonedDateTimeISO(zone).subtract({ days: 7 }).toInstant(),
      bucket: 'hour',
      buckets: DAY_HOURS,
    };
  }
  const days = RANGE_DAYS[range];
  const from = today.subtract({ days: days - 1 });
  return {
    from: from.toInstant(),
    to: now,
    previousFrom: from.subtract({ days }).toInstant(),
    previousTo: now.toZonedDateTimeISO(zone).subtract({ days }).toInstant(),
    bucket: 'day',
    buckets: days,
  };
}

/** The first instant the dashboard reads deliveries from (the earliest of both periods and the on-time chart). */
export function overviewReadFrom(
  period: OverviewPeriod,
  now: Temporal.Instant,
  zone: string,
): Temporal.Instant {
  const onTimeFrom = startOfDay(now, zone)
    .subtract({ days: onTimeDays(period) - 1 })
    .toInstant();
  return Temporal.Instant.compare(onTimeFrom, period.previousFrom) < 0
    ? onTimeFrom
    : period.previousFrom;
}

const onTimeDays = (period: OverviewPeriod): number =>
  period.bucket === 'day' ? Math.max(period.buckets, ON_TIME_MIN_DAYS) : ON_TIME_MIN_DAYS;

const within = (
  at: Temporal.Instant | null,
  from: Temporal.Instant,
  to: Temporal.Instant,
): boolean =>
  at !== null && Temporal.Instant.compare(at, from) >= 0 && Temporal.Instant.compare(at, to) < 0;

const minutesBetween = (from: Temporal.Instant, to: Temporal.Instant): number =>
  (to.epochMilliseconds - from.epochMilliseconds) / 60_000;

/** The time a delivery was promised by: a scheduled one's window end, else booking plus the service level. */
export function promisedBy(delivery: OverviewDelivery, level: ServiceLevel): Temporal.Instant {
  if (delivery.mode === 'scheduled' && delivery.windowEnd !== null) return delivery.windowEnd;
  return delivery.createdAt.add({ minutes: level.onDemandMinutes });
}

export function isOnTime(delivery: OverviewDelivery, level: ServiceLevel): boolean {
  return (
    delivery.deliveredAt !== null &&
    Temporal.Instant.compare(delivery.deliveredAt, promisedBy(delivery, level)) <= 0
  );
}

/** The middle value, or null for none (the mean of the two middle values for an even count). */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;

export interface OverviewFigures {
  /** Bookings made in the period. */
  readonly booked: number;
  readonly delivered: number;
  /** Delivered by the promised time, of the deliveries delivered in the period; null with none. */
  readonly onTimePercent: number | null;
  /** Median minutes from dispatch opening (on-demand: booking) to pickup. */
  readonly toPickupMinutes: number | null;
  /** Median minutes from pickup to hand-over. */
  readonly toDropoffMinutes: number | null;
  /** Failed hand-overs, of every hand-over tried (delivered or failed) in the period. */
  readonly failedPercent: number | null;
  readonly cancelled: number;
  readonly coldBreaches: number;
  /** The booked prices of the period's bookings that were not cancelled. */
  readonly feesMinor: number;
}

export function overviewFigures(
  deliveries: readonly OverviewDelivery[],
  from: Temporal.Instant,
  to: Temporal.Instant,
  level: ServiceLevel,
): OverviewFigures {
  const booked = deliveries.filter((d) => within(d.createdAt, from, to));
  const delivered = deliveries.filter((d) => within(d.deliveredAt, from, to));
  const failed = deliveries.filter((d) => within(d.failedAt, from, to));
  const toPickup = deliveries
    .filter((d) => within(d.pickedUpAt, from, to))
    .map((d) => minutesBetween(d.dispatchOpenedAt ?? d.createdAt, d.pickedUpAt!));
  const toDropoff = delivered
    .filter((d) => d.pickedUpAt !== null)
    .map((d) => minutesBetween(d.pickedUpAt!, d.deliveredAt!));
  const round = (value: number | null) => (value === null ? null : Math.round(value));
  return {
    booked: booked.length,
    delivered: delivered.length,
    onTimePercent: percent(delivered.filter((d) => isOnTime(d, level)).length, delivered.length),
    toPickupMinutes: round(median(toPickup)),
    toDropoffMinutes: round(median(toDropoff)),
    failedPercent: percent(failed.length, failed.length + delivered.length),
    cancelled: deliveries.filter((d) => within(d.cancelledAt, from, to)).length,
    coldBreaches: booked.filter((d) => d.coldBreach).length,
    feesMinor: booked
      .filter((d) => d.status !== 'CANCELLED')
      .reduce((sum, d) => sum + d.totalMinor, 0),
  };
}

/** Bookings per hour or day of the period, and of the period before at the same positions. */
export interface OverviewSeries {
  /** Start of each bucket. */
  readonly starts: readonly Temporal.Instant[];
  readonly current: readonly (number | null)[];
  readonly previous: readonly number[];
}

function bucketStarts(
  from: Temporal.Instant,
  period: OverviewPeriod,
  zone: string,
): Temporal.Instant[] {
  const first = from.toZonedDateTimeISO(zone);
  return Array.from({ length: period.buckets }, (_, index) =>
    (period.bucket === 'hour'
      ? first.add({ hours: index })
      : first.add({ days: index })
    ).toInstant(),
  );
}

function countInto(
  starts: readonly Temporal.Instant[],
  end: Temporal.Instant,
  times: readonly Temporal.Instant[],
): number[] {
  return starts.map((start, index) => {
    const next = starts[index + 1] ?? end;
    return times.filter((at) => within(at, start, next)).length;
  });
}

export function bookingSeries(
  deliveries: readonly OverviewDelivery[],
  period: OverviewPeriod,
  zone: string,
): OverviewSeries {
  const starts = bucketStarts(period.from, period, zone);
  const previousStarts = bucketStarts(period.previousFrom, period, zone);
  const created = deliveries.map((d) => d.createdAt);
  const end = (from: Temporal.Instant) =>
    period.bucket === 'hour'
      ? from.toZonedDateTimeISO(zone).add({ days: 1 }).toInstant()
      : from.toZonedDateTimeISO(zone).add({ days: period.buckets }).toInstant();
  const current = countInto(starts, end(period.from), created);
  return {
    starts,
    // Buckets that have not started yet are empty, not zero, so the line stops at now.
    current: current.map((count, index) =>
      Temporal.Instant.compare(starts[index]!, period.to) > 0 ? null : count,
    ),
    previous: countInto(previousStarts, end(period.previousFrom), created),
  };
}

export interface OnTimeDay {
  readonly start: Temporal.Instant;
  /** Null on a day nothing was delivered. */
  readonly percent: number | null;
  readonly delivered: number;
}

/** On-time rate per local day, oldest first, ending today. */
export function onTimeByDay(
  deliveries: readonly OverviewDelivery[],
  period: OverviewPeriod,
  now: Temporal.Instant,
  zone: string,
  level: ServiceLevel,
): OnTimeDay[] {
  const days = onTimeDays(period);
  const first = startOfDay(now, zone).subtract({ days: days - 1 });
  return Array.from({ length: days }, (_, index) => {
    const start = first.add({ days: index });
    const done = deliveries.filter((d) =>
      within(d.deliveredAt, start.toInstant(), start.add({ days: 1 }).toInstant()),
    );
    return {
      start: start.toInstant(),
      delivered: done.length,
      percent: percent(done.filter((d) => isOnTime(d, level)).length, done.length),
    };
  });
}

export interface OverviewGroupRow {
  readonly name: string;
  readonly deliveries: number;
  readonly onTimePercent: number | null;
}

/** The busiest groups (sellers, areas, suburbs) of the period's bookings, most first. */
export function busiest(
  deliveries: readonly OverviewDelivery[],
  from: Temporal.Instant,
  to: Temporal.Instant,
  level: ServiceLevel,
  keyOf: (delivery: OverviewDelivery) => string | null,
  limit = OVERVIEW_TOP,
): OverviewGroupRow[] {
  const groups = new Map<string, OverviewDelivery[]>();
  for (const delivery of deliveries) {
    if (!within(delivery.createdAt, from, to)) continue;
    const key = keyOf(delivery);
    if (key === null || key === '') continue;
    groups.set(key, [...(groups.get(key) ?? []), delivery]);
  }
  return [...groups.entries()]
    .map(([name, rows]) => {
      const done = rows.filter((d) => d.deliveredAt !== null);
      return {
        name,
        deliveries: rows.length,
        onTimePercent: percent(done.filter((d) => isOnTime(d, level)).length, done.length),
      };
    })
    .sort((a, b) => b.deliveries - a.deliveries || a.name.localeCompare(b.name))
    .slice(0, limit);
}

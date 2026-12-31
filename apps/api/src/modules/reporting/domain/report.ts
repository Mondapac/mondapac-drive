import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  CANCEL_REASONS,
  FAILURE_REASONS,
  type CancelReason,
  type CourierCost,
  type DeliveryFact,
  type DispatchFact,
  type FailureReason,
} from './report-facts';

// The panel's reports (package 71): what the Market's deliveries did in a period against the
// period before, by hour or day in the Market's time zone, by reason, service area, seller,
// dispatch round and courier, with the fees and the courier pay. Pure: the use case reads the
// rows and the Clock, this file only counts. Nothing here names a Market.

export const REPORT_RANGES = ['today', '7d', '30d', 'custom'] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

/**
 * The parts of the report a page may ask for by name (package 108, the marketplace's Analytics
 * structure: each page reads only what its cards show). The period, the KPI figures against the
 * period before and the Market's settings always come; these are the heavier parts on top.
 */
export const REPORT_SECTIONS = [
  'series',
  'by-hour',
  'reasons',
  'areas',
  'sellers',
  'dispatch',
  'couriers',
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** Why a `sections` list is refused, one code (the marketplace's `details.fields` codes). */
export type SectionsRefusal = 'format' | 'required' | 'enum' | 'duplicate';

const isSection = (name: string): name is ReportSection =>
  (REPORT_SECTIONS as readonly string[]).includes(name);

/**
 * The `sections` query: a comma list of {@link REPORT_SECTIONS}. Left out: null, every section;
 * empty: none (a page of KPI figures only). Refused: not one text (`format`, also the parameter given twice), an empty name (`required`),
 * a name not in the set (`enum`), a name given twice (`duplicate`).
 */
export function parseReportSections(value: unknown):
  | { readonly ok: true; readonly value: ReadonlySet<ReportSection> | null }
  | {
      readonly ok: false;
      readonly error: SectionsRefusal;
    } {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, error: 'format' };
  if (value === '') return { ok: true, value: new Set() };
  const names = value.split(',').map((name) => name.trim());
  const wanted = new Set<ReportSection>();
  for (const name of names) {
    if (name === '') return { ok: false, error: 'required' };
    if (!isSection(name)) return { ok: false, error: 'enum' };
    if (wanted.has(name)) return { ok: false, error: 'duplicate' };
    wanted.add(name);
  }
  return { ok: true, value: wanted };
}

/** The longest custom period, in days. */
export const MAX_CUSTOM_DAYS = 92;
/** How far back a custom period may start, in days before today. */
export const MAX_LOOKBACK_DAYS = 731;
/** Rows of the sellers table. */
export const TOP_SELLERS = 10;

export interface ServiceLevel {
  readonly onDemandMinutes: number;
  readonly onTimeTargetPercent: number;
}

/** A delivery with its dispatch facts and courier pay, as the figures read it. */
export interface ReportRow {
  readonly fact: DeliveryFact;
  readonly dispatch: DispatchFact | undefined;
  readonly cost: CourierCost | undefined;
}

export interface ReportPeriod {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The same length just before (today: the same hours a week ago). */
  readonly previousFrom: Temporal.Instant;
  readonly previousTo: Temporal.Instant;
  /** Hours of the local day for one day, local days otherwise. */
  readonly bucket: 'hour' | 'day';
  readonly buckets: number;
  /** The local dates of the period's first and last day. */
  readonly firstDay: Temporal.PlainDate;
  readonly lastDay: Temporal.PlainDate;
}

/**
 * A period refused: dates out of order, starting in the future or more than
 * {@link MAX_LOOKBACK_DAYS} days ago, or longer than {@link MAX_CUSTOM_DAYS}.
 */
export type PeriodProblem = 'report.period-invalid' | 'report.period-too-long';

const RANGE_DAYS = { '7d': 7, '30d': 30 } as const;

/**
 * The period of a range at `now`, in the Market's zone. A custom range runs from the start of
 * `from` to the end of `to` (both local dates, `to` included), cut at `now`.
 */
export function reportPeriod(
  range: ReportRange,
  now: Temporal.Instant,
  zone: string,
  custom?: { readonly from: Temporal.PlainDate; readonly to: Temporal.PlainDate },
): ReportPeriod | PeriodProblem {
  const today = now.toZonedDateTimeISO(zone).startOfDay();
  if (range === 'today') {
    return {
      from: today.toInstant(),
      to: now,
      previousFrom: today.subtract({ days: 7 }).toInstant(),
      previousTo: now.toZonedDateTimeISO(zone).subtract({ days: 7 }).toInstant(),
      bucket: 'hour',
      buckets: 24,
      firstDay: today.toPlainDate(),
      lastDay: today.toPlainDate(),
    };
  }
  if (range !== 'custom') {
    const days = RANGE_DAYS[range];
    const first = today.subtract({ days: days - 1 });
    return {
      from: first.toInstant(),
      to: now,
      previousFrom: first.subtract({ days }).toInstant(),
      previousTo: now.toZonedDateTimeISO(zone).subtract({ days }).toInstant(),
      bucket: 'day',
      buckets: days,
      firstDay: first.toPlainDate(),
      lastDay: today.toPlainDate(),
    };
  }
  if (custom === undefined) return 'report.period-invalid';
  const { from, to } = custom;
  if (
    Temporal.PlainDate.compare(from, to) > 0 ||
    Temporal.PlainDate.compare(from, today.toPlainDate()) > 0 ||
    Temporal.PlainDate.compare(from, today.toPlainDate().subtract({ days: MAX_LOOKBACK_DAYS })) < 0
  ) {
    return 'report.period-invalid';
  }
  const lastDay =
    Temporal.PlainDate.compare(to, today.toPlainDate()) > 0 ? today.toPlainDate() : to;
  const days = from.until(lastDay, { largestUnit: 'days' }).days + 1;
  if (days > MAX_CUSTOM_DAYS) return 'report.period-too-long';
  const start = from.toZonedDateTime({ timeZone: zone });
  const endOfLast = lastDay.add({ days: 1 }).toZonedDateTime({ timeZone: zone }).toInstant();
  const end = Temporal.Instant.compare(endOfLast, now) > 0 ? now : endOfLast;
  const length = end.epochMilliseconds - start.toInstant().epochMilliseconds;
  return {
    from: start.toInstant(),
    to: end,
    previousFrom: start.subtract({ days }).toInstant(),
    previousTo: Temporal.Instant.fromEpochMilliseconds(
      start.subtract({ days }).toInstant().epochMilliseconds + length,
    ),
    bucket: days === 1 ? 'hour' : 'day',
    buckets: days === 1 ? 24 : days,
    firstDay: from,
    lastDay,
  };
}

const within = (
  at: Temporal.Instant | null,
  from: Temporal.Instant,
  to: Temporal.Instant,
): boolean =>
  at !== null && Temporal.Instant.compare(at, from) >= 0 && Temporal.Instant.compare(at, to) < 0;

const minutesBetween = (from: Temporal.Instant, to: Temporal.Instant): number =>
  (to.epochMilliseconds - from.epochMilliseconds) / 60_000;

/** The time a delivery was promised by: a scheduled one's window end, else booking plus the service level. */
export function promisedBy(fact: DeliveryFact, level: ServiceLevel): Temporal.Instant {
  if (fact.mode === 'scheduled' && fact.windowEnd !== null) return fact.windowEnd;
  return fact.bookedAt.add({ minutes: level.onDemandMinutes });
}

export function isOnTime(fact: DeliveryFact, level: ServiceLevel): boolean {
  return (
    fact.deliveredAt !== null &&
    Temporal.Instant.compare(fact.deliveredAt, promisedBy(fact, level)) <= 0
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

const rounded = (value: number | null): number | null =>
  value === null ? null : Math.round(value);

const perEach = (total: number, count: number): number | null =>
  count === 0 ? null : Math.round(total / count);

export interface ReportFigures {
  /** Bookings made in the period. */
  readonly booked: number;
  readonly delivered: number;
  /** Delivered by the promised time, of the deliveries delivered in the period. */
  readonly onTimePercent: number | null;
  /** Median minutes from dispatch opening (on-demand: booking) to pickup. */
  readonly toPickupMinutes: number | null;
  /** Median minutes from pickup to hand-over. */
  readonly toDropoffMinutes: number | null;
  readonly failed: number;
  /** Failed hand-overs, of every hand-over tried (delivered or failed) in the period. */
  readonly failedPercent: number | null;
  readonly cancelled: number;
  /** Chilled or frozen bookings, and those of them with a cold-chain breach. */
  readonly coldBookings: number;
  readonly coldBreaches: number;
  /** The booked prices of the period's bookings that were not cancelled. */
  readonly feesMinor: number;
  readonly feePerDeliveryMinor: number | null;
  /** Courier pay of the deliveries delivered in the period (payouts' record, tax excluded). */
  readonly courierCostMinor: number;
  readonly courierCostPerDeliveryMinor: number | null;
  /** Courier pay as a share of the fees of the same deliveries. */
  readonly courierCostPercent: number | null;
}

export function reportFigures(
  rows: readonly ReportRow[],
  from: Temporal.Instant,
  to: Temporal.Instant,
  level: ServiceLevel,
): ReportFigures {
  const booked = rows.filter((r) => within(r.fact.bookedAt, from, to));
  const delivered = rows.filter((r) => within(r.fact.deliveredAt, from, to));
  const failed = rows.filter((r) => within(r.fact.failedAt, from, to));
  const toPickup = rows
    .filter((r) => within(r.fact.pickedUpAt, from, to))
    .map((r) => minutesBetween(r.fact.dispatchOpenedAt ?? r.fact.bookedAt, r.fact.pickedUpAt!));
  const toDropoff = delivered
    .filter((r) => r.fact.pickedUpAt !== null)
    .map((r) => minutesBetween(r.fact.pickedUpAt!, r.fact.deliveredAt!));
  const charged = booked.filter((r) => r.fact.status !== 'CANCELLED');
  const fees = charged.reduce((sum, r) => sum + r.fact.feeMinor, 0);
  const costed = delivered.filter((r) => r.cost !== undefined);
  const cost = costed.reduce((sum, r) => sum + r.cost!.amountMinor, 0);
  const costedFees = costed.reduce((sum, r) => sum + r.fact.feeMinor, 0);
  const cold = booked.filter((r) => r.fact.temperature !== 'ambient');
  return {
    booked: booked.length,
    delivered: delivered.length,
    onTimePercent: percent(
      delivered.filter((r) => isOnTime(r.fact, level)).length,
      delivered.length,
    ),
    toPickupMinutes: rounded(median(toPickup)),
    toDropoffMinutes: rounded(median(toDropoff)),
    failed: failed.length,
    failedPercent: percent(failed.length, failed.length + delivered.length),
    cancelled: rows.filter((r) => within(r.fact.cancelledAt, from, to)).length,
    coldBookings: cold.length,
    coldBreaches: cold.filter((r) => r.fact.coldBreach).length,
    feesMinor: fees,
    feePerDeliveryMinor: perEach(fees, charged.length),
    courierCostMinor: cost,
    courierCostPerDeliveryMinor: perEach(cost, costed.length),
    courierCostPercent: percent(cost, costedFees),
  };
}

/** One hour or day of the period. */
export interface ReportBucket {
  readonly start: Temporal.Instant;
  readonly booked: number;
  readonly delivered: number;
  readonly onTimePercent: number | null;
  /** Bookings of the same position in the period before. */
  readonly previousBooked: number;
}

function bucketStarts(from: Temporal.Instant, period: ReportPeriod, zone: string) {
  const first = from.toZonedDateTimeISO(zone);
  return Array.from({ length: period.buckets }, (_, index) =>
    (period.bucket === 'hour'
      ? first.add({ hours: index })
      : first.add({ days: index })
    ).toInstant(),
  );
}

/** Bookings, deliveries and on-time rate by bucket; a bucket that has not started yet is left out. */
export function reportSeries(
  rows: readonly ReportRow[],
  period: ReportPeriod,
  zone: string,
  level: ServiceLevel,
): ReportBucket[] {
  const starts = bucketStarts(period.from, period, zone);
  const previous = bucketStarts(period.previousFrom, period, zone);
  const step = (start: Temporal.Instant) =>
    start
      .toZonedDateTimeISO(zone)
      .add(period.bucket === 'hour' ? { hours: 1 } : { days: 1 })
      .toInstant();
  return starts
    .map((start, index) => ({ start, index }))
    .filter(({ start }) => Temporal.Instant.compare(start, period.to) < 0)
    .map(({ start, index }) => {
      const end = step(start);
      const delivered = rows.filter((r) => within(r.fact.deliveredAt, start, end));
      const before = previous[index]!;
      return {
        start,
        booked: rows.filter((r) => within(r.fact.bookedAt, start, end)).length,
        delivered: delivered.length,
        onTimePercent: percent(
          delivered.filter((r) => isOnTime(r.fact, level)).length,
          delivered.length,
        ),
        previousBooked: rows.filter((r) => within(r.fact.bookedAt, before, step(before))).length,
      };
    });
}

/** Bookings of the period by local hour of day, 0 to 23. */
export function bookingsByHour(
  rows: readonly ReportRow[],
  period: ReportPeriod,
  zone: string,
): number[] {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const r of rows) {
    if (!within(r.fact.bookedAt, period.from, period.to)) continue;
    const hour = r.fact.bookedAt.toZonedDateTimeISO(zone).hour;
    hours[hour] = (hours[hour] ?? 0) + 1;
  }
  return hours;
}

export interface ReasonCounts {
  readonly failed: readonly { readonly reason: FailureReason; readonly count: number }[];
  readonly cancelled: readonly {
    readonly reason: CancelReason | 'unknown';
    readonly count: number;
  }[];
}

/** Why the period's failures and cancellations happened, most frequent first; zero counts left out. */
export function reasonCounts(rows: readonly ReportRow[], period: ReportPeriod): ReasonCounts {
  const failed = FAILURE_REASONS.map((reason) => ({
    reason,
    count: rows.filter(
      (r) =>
        within(r.fact.failedAt, period.from, period.to) &&
        (r.fact.failureReason ?? 'courier-reported') === reason,
    ).length,
  }));
  const cancelled = [...CANCEL_REASONS, 'unknown' as const].map((reason) => ({
    reason,
    count: rows.filter(
      (r) =>
        within(r.fact.cancelledAt, period.from, period.to) &&
        (r.fact.cancelReason ?? 'unknown') === reason,
    ).length,
  }));
  const ranked = <T extends { readonly count: number }>(list: T[]) =>
    list.filter((entry) => entry.count > 0).sort((a, b) => b.count - a.count);
  return { failed: ranked(failed), cancelled: ranked(cancelled) };
}

/** One service area or seller of the period. */
export interface GroupFigures {
  /** What the rows were grouped by: the area code, or the seller key (package 67). */
  readonly key: string;
  /** What the panel shows: the key, or the seller's name as most often booked. */
  readonly name: string;
  readonly booked: number;
  readonly delivered: number;
  readonly onTimePercent: number | null;
  readonly failedPercent: number | null;
  readonly toPickupMinutes: number | null;
  readonly feesMinor: number;
}

/**
 * The period's figures of each value of `key`, most bookings first (ties by name). With `label`,
 * the group shows the label most of its rows carry (ties: the first seen), so a seller booked as
 * "Halal Butcher" and " halal butcher" is one row (Hassan 71 M1: one seller, one key).
 */
export function byGroup(
  rows: readonly ReportRow[],
  period: ReportPeriod,
  level: ServiceLevel,
  key: (fact: DeliveryFact) => string,
  limit?: number,
  label?: (fact: DeliveryFact) => string,
): GroupFigures[] {
  const groups = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const value = key(r.fact);
    if (value === '') continue;
    groups.set(value, [...(groups.get(value) ?? []), r]);
  }
  const list = [...groups.entries()]
    .map(([value, members]) => {
      const figures = reportFigures(members, period.from, period.to, level);
      return {
        key: value,
        name: label === undefined ? value : mostCommon(members.map((m) => label(m.fact))),
        booked: figures.booked,
        delivered: figures.delivered,
        onTimePercent: figures.onTimePercent,
        failedPercent: figures.failedPercent,
        toPickupMinutes: figures.toPickupMinutes,
        feesMinor: figures.feesMinor,
      };
    })
    .filter((group) => group.booked + group.delivered > 0)
    .sort((a, b) => b.booked - a.booked || a.name.localeCompare(b.name));
  return limit === undefined ? list : list.slice(0, limit);
}

/** The seller key of a pickup contact name, as the delivery module keys sellers: trimmed, lower case. */
export function sellerKeyOf(name: string): string {
  return name.trim().toLowerCase();
}

function mostCommon(values: readonly string[]): string {
  const counts = new Map<string, number>();
  let best = values[0] ?? '';
  for (const raw of values) {
    const value = raw.trim();
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > (counts.get(best) ?? 0)) best = value;
  }
  return best;
}

export const DISPATCH_OUTCOMES = [
  'round-1',
  'round-2',
  'round-3-plus',
  'direct',
  'manual',
  'no-courier',
] as const;
export type DispatchOutcome = (typeof DISPATCH_OUTCOMES)[number];

export interface DispatchFigures {
  /** Deliveries booked in the period by how they found a courier; those still dispatching are left out. */
  readonly outcomes: readonly { readonly outcome: DispatchOutcome; readonly count: number }[];
  /** Offers sent per delivery that had at least one. */
  readonly offersPerDelivery: number | null;
}

function outcomeOf(r: ReportRow): DispatchOutcome | null {
  const d = r.dispatch;
  if (d?.assignMethod === 'offer') {
    const round = d.acceptedRound ?? 1;
    return round <= 1 ? 'round-1' : round === 2 ? 'round-2' : 'round-3-plus';
  }
  if (d?.assignMethod === 'direct') return 'direct';
  if (d?.assignMethod === 'manual' || (d === undefined && r.fact.assignedAt !== null)) {
    return 'manual';
  }
  return d?.exhausted === true ? 'no-courier' : null;
}

export function dispatchFigures(rows: readonly ReportRow[], period: ReportPeriod): DispatchFigures {
  const booked = rows.filter((r) => within(r.fact.bookedAt, period.from, period.to));
  const outcomes = DISPATCH_OUTCOMES.map((outcome) => ({
    outcome,
    count: booked.filter((r) => outcomeOf(r) === outcome).length,
  }));
  const offered = booked.filter((r) => (r.dispatch?.offersSent ?? 0) > 0);
  const offers = offered.reduce((sum, r) => sum + r.dispatch!.offersSent, 0);
  return {
    outcomes,
    offersPerDelivery:
      offered.length === 0 ? null : Math.round((offers / offered.length) * 10) / 10,
  };
}

export interface CourierFigures {
  /** Couriers who delivered or failed at least one hand-over in the period. */
  readonly activeCouriers: number;
  readonly deliveriesPerCourier: number | null;
  /** Median minutes from assignment to hand-over (delivered or failed). */
  readonly busyMinutesPerDelivery: number | null;
  /** Hours couriers spent carrying the period's hand-overs, assignment to hand-over. */
  readonly busyHours: number;
}

export function courierFigures(rows: readonly ReportRow[], period: ReportPeriod): CourierFigures {
  const ended = rows.filter(
    (r) =>
      r.fact.courierId !== null &&
      (within(r.fact.deliveredAt, period.from, period.to) ||
        within(r.fact.failedAt, period.from, period.to)),
  );
  const couriers = new Set(ended.map((r) => r.fact.courierId!));
  const delivered = ended.filter((r) => within(r.fact.deliveredAt, period.from, period.to));
  const busy = ended
    .filter((r) => r.fact.assignedAt !== null)
    .map((r) => minutesBetween(r.fact.assignedAt!, (r.fact.deliveredAt ?? r.fact.failedAt)!))
    .filter((minutes) => minutes >= 0);
  return {
    activeCouriers: couriers.size,
    deliveriesPerCourier:
      couriers.size === 0 ? null : Math.round((delivered.length / couriers.size) * 10) / 10,
    busyMinutesPerDelivery: rounded(median(busy)),
    busyHours: Math.round(busy.reduce((sum, minutes) => sum + minutes, 0) / 6) / 10,
  };
}

/** One local day of one service area: a line of the CSV export. Figures only, no person. */
export interface DailyAreaLine {
  readonly day: Temporal.PlainDate;
  readonly serviceAreaCode: string;
  readonly figures: ReportFigures;
}

/** The period's figures by local day and service area, oldest day first; empty lines left out. */
export function dailyAreaLines(
  rows: readonly ReportRow[],
  period: ReportPeriod,
  zone: string,
  level: ServiceLevel,
): DailyAreaLine[] {
  const areas = [...new Set(rows.map((r) => r.fact.serviceAreaCode))].sort();
  const lines: DailyAreaLine[] = [];
  for (
    let day = period.firstDay;
    Temporal.PlainDate.compare(day, period.lastDay) <= 0;
    day = day.add({ days: 1 })
  ) {
    const start = day.toZonedDateTime({ timeZone: zone }).toInstant();
    const nextDay = day.add({ days: 1 }).toZonedDateTime({ timeZone: zone }).toInstant();
    const end = Temporal.Instant.compare(nextDay, period.to) > 0 ? period.to : nextDay;
    for (const area of areas) {
      const members = rows.filter((r) => r.fact.serviceAreaCode === area);
      const figures = reportFigures(members, start, end, level);
      if (figures.booked + figures.delivered + figures.failed + figures.cancelled === 0) continue;
      lines.push({ day, serviceAreaCode: area, figures });
    }
  }
  return lines;
}

/** The earliest booking time the report reads (a scheduled delivery is booked up to `maxDaysAhead` before). */
export function reportReadFrom(period: ReportPeriod, maxDaysAhead: number): Temporal.Instant {
  return period.previousFrom.subtract({ hours: maxDaysAhead * 24 });
}

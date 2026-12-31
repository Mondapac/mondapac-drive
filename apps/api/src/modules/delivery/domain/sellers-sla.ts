import { Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryStatus } from './delivery-status';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings, SellerSlaSettings } from './market-settings';
import { waitingCharge } from './pricing';
import type { DeliveryMode } from './schedule';
import { groupBySeller, pickupWaitSeconds, type SellerBooking } from './sellers';

// The seller SLA of package 101: when an order is expected ready, when its on-demand offers may
// go out while ready gating is on, and the seller scorecard (prep time against the promise, the
// courier's wait at the pickup, orders not ready, cold-chain breaches at the pickup, waiting
// charges of the seller's fault). Pure functions; every number comes from the Market's
// `delivery.sellers.sla` settings.

/** The statuses in which a seller may still say the order is ready: before the pickup. */
export const READY_OPEN_STATUSES: readonly DeliveryStatus[] = Object.freeze([
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
]);

/** What the delivery keeps about its order's readiness, beside its state (not versioned). */
export interface ReadyFacts {
  /** The prep minutes promised at booking (or the Market's default); null when none. */
  readonly prepMinutes: number | null;
  /** When the order is expected ready: booking time plus the prep minutes; null when none. */
  readonly readyBy: Temporal.Instant | null;
  /** When the seller said the order is ready; null until then. */
  readonly readyAt: Temporal.Instant | null;
}

export const NO_READY_FACTS: ReadyFacts = Object.freeze({
  prepMinutes: null,
  readyBy: null,
  readyAt: null,
});

/**
 * The prep minutes of a new booking: the booking's own (at most the Market's longest), or the
 * Market's default for an on-demand booking that names none (0 means none). A scheduled
 * delivery is timed by its window, so it takes only the minutes the booking names.
 */
export function prepMinutesOf(
  asked: number | undefined,
  mode: DeliveryMode,
  sla: Pick<SellerSlaSettings, 'defaultPrepMinutes' | 'maxPrepMinutes'>,
): number | null {
  if (asked !== undefined) {
    if (!Number.isSafeInteger(asked) || asked < 0 || asked > sla.maxPrepMinutes) {
      throw new DeliveryDomainError(
        'ready.prep-too-long',
        `prepMinutes must be a whole number from 0 to ${sla.maxPrepMinutes}`,
      );
    }
    return asked;
  }
  if (mode !== 'on_demand' || sla.defaultPrepMinutes === 0) return null;
  return sla.defaultPrepMinutes;
}

/** The ready facts of a booking made at `createdAt` with `prepMinutes`. */
export function readyFactsOf(prepMinutes: number | null, createdAt: Temporal.Instant): ReadyFacts {
  return {
    prepMinutes,
    readyBy: prepMinutes === null ? null : createdAt.add({ minutes: prepMinutes }),
    readyAt: null,
  };
}

/**
 * The earliest instant an on-demand delivery's offers may go out: with ready gating `on`, an
 * expected ready time and no ready signal yet, `offerLeadMinutes` before the ready time when that
 * is still ahead. Undefined means at once (gating off or in shadow, a scheduled delivery, no
 * ready time, already ready, or the time has come). A dispatcher may still assign at any moment.
 */
export function offerNotBefore(
  facts: ReadyFacts,
  mode: DeliveryMode,
  sla: Pick<SellerSlaSettings, 'readyGating' | 'offerLeadMinutes'>,
  now: Temporal.Instant,
): Temporal.Instant | undefined {
  if (sla.readyGating !== 'on' || mode !== 'on_demand') return undefined;
  if (facts.readyAt !== null || facts.readyBy === null) return undefined;
  const at = facts.readyBy.subtract({ minutes: sla.offerLeadMinutes });
  return Temporal.Instant.compare(at, now) > 0 ? at : undefined;
}

/** A ready signal is taken only before the pickup; afterwards it is `ready.too-late`. */
export function assertReadyOpen(status: DeliveryStatus): void {
  if (!READY_OPEN_STATUSES.includes(status)) {
    throw new DeliveryDomainError(
      'ready.too-late',
      `The order can no longer be marked ready: the delivery is ${status}`,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// The scorecard

/** Whether a figure meets its target; `no-data` when nothing was measured. */
export type TargetState = 'meets' | 'misses' | 'no-data';

export interface SellerScore {
  readonly sellerKey: string;
  readonly name: string;
  readonly deliveries: number;
  /** Bookings whose courier reached the pickup. */
  readonly pickups: number;
  /** Bookings the seller marked ready. */
  readonly readySignals: number;
  /** Bookings with a promised prep time that the seller marked ready. */
  readonly prepMeasured: number;
  /** Of those, ready within the promise plus the grace minutes. */
  readonly prepOnTime: number;
  readonly prepOnTimePercent: number | null;
  /** Mean minutes from booking to the ready signal, whole minutes half up. */
  readonly avgPrepMinutes: number | null;
  /** Mean prep minutes promised over the bookings measured. */
  readonly avgPromisedMinutes: number | null;
  /** Mean seconds the courier waited at the pickup, over the pickups. */
  readonly avgWaitSeconds: number | null;
  /**
   * Pickups where the order was not ready: the courier waited longer than the Market's late
   * pickup minutes and the seller had not said it was ready before the courier arrived.
   */
  readonly notReady: number;
  readonly notReadyPercent: number | null;
  /**
   * Seconds couriers spent at the pickup before the seller's ready signal: what ready gating
   * saves (shown while gating is in shadow).
   */
  readonly waitBeforeReadySeconds: number;
  /** Pickups where the courier's reading was over the cold-chain limit. */
  readonly coldBreachesAtPickup: number;
  /** The waiting charges of not-ready pickups (the seller's fault), minor units. */
  readonly sellerFaultChargeMinor: number;
  /** Every pickup waiting charge billed to the merchant, minor units. */
  readonly pickupChargeMinor: number;
  readonly currency: string;
  /**
   * Couriers' mean pickup rating, from the ratings of package 95; null until couriers rate
   * pickups.
   */
  readonly pickupRating: number | null;
  readonly targets: {
    readonly prepOnTime: TargetState;
    readonly notReady: TargetState;
    readonly wait: TargetState;
  };
}

/** n / d as a whole percent, half up; null when d is 0. */
export function percentOf(n: number, d: number): number | null {
  if (d === 0) return null;
  return Math.floor((n * 200 + d) / (d * 2));
}

/** The mean of whole numbers, half up; null when there are none. */
function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Math.floor((sum * 2 + values.length) / (values.length * 2));
}

/** When the courier last reached the pickup, if they did. */
function arrivedAt(booking: SellerBooking): Temporal.Instant | undefined {
  return booking.history.filter((entry) => entry.type === 'arrived_at_pickup').at(-1)?.at;
}

/** When the courier collected the parcel, if they did. */
function pickedUpAt(booking: SellerBooking): Temporal.Instant | undefined {
  return booking.history.filter((entry) => entry.type === 'picked_up').at(-1)?.at;
}

const seconds = (from: Temporal.Instant, to: Temporal.Instant): number =>
  Math.max(0, Math.floor((to.epochMilliseconds - from.epochMilliseconds) / 1000));

const before = (a: Temporal.Instant, b: Temporal.Instant): boolean =>
  Temporal.Instant.compare(a, b) <= 0;

/** Whether the order was not ready at a pickup (see {@link SellerScore.notReady}). */
export function wasNotReady(
  booking: SellerBooking,
  lateMinutes: number,
  now: Temporal.Instant,
): boolean {
  const arrived = arrivedAt(booking);
  if (arrived === undefined) return false;
  if (pickupWaitSeconds(booking, now) <= lateMinutes * 60) return false;
  const readyAt = booking.readyAt ?? null;
  return readyAt === null || !before(readyAt, arrived);
}

function stateOf(value: number | null, target: number, higherIsBetter: boolean): TargetState {
  if (value === null) return 'no-data';
  return (higherIsBetter ? value >= target : value <= target) ? 'meets' : 'misses';
}

type ScoreSettings = Pick<
  MarketDeliverySettings,
  'currency' | 'pricesIncludeTax' | 'taxRateBps' | 'sellers' | 'rateCard'
>;

/** One seller's scorecard over its bookings of the window. */
export function scoreOf(
  sellerKey: string,
  bookings: readonly SellerBooking[],
  settings: ScoreSettings,
  now: Temporal.Instant,
): SellerScore {
  const { sla, latePickupMinutes } = settings.sellers;
  const latest = bookings.reduce((a, b) =>
    Temporal.Instant.compare(b.createdAt, a.createdAt) > 0 ? b : a,
  );
  const waits: number[] = [];
  const prepMinutes: number[] = [];
  const promised: number[] = [];
  let pickups = 0;
  let readySignals = 0;
  let prepOnTime = 0;
  let notReady = 0;
  let waitBeforeReady = 0;
  let coldBreaches = 0;
  let sellerFault = 0;
  let pickupCharge = 0;
  for (const booking of bookings) {
    const readyAt = booking.readyAt ?? null;
    if (readyAt !== null) {
      readySignals += 1;
      prepMinutes.push(Math.round(seconds(booking.createdAt, readyAt) / 60));
      const promise = booking.prepMinutes ?? null;
      if (promise !== null) {
        promised.push(promise);
        const due = booking.createdAt.add({ minutes: promise + sla.prepGraceMinutes });
        if (before(readyAt, due)) prepOnTime += 1;
      }
    }
    if (booking.pickupColdBreach === true) coldBreaches += 1;
    const arrived = arrivedAt(booking);
    if (arrived === undefined) continue;
    pickups += 1;
    const waited = pickupWaitSeconds(booking, now);
    waits.push(waited);
    if (readyAt !== null && !before(readyAt, arrived)) {
      const left = pickedUpAt(booking) ?? now;
      waitBeforeReady += seconds(arrived, before(readyAt, left) ? readyAt : left);
    }
    const charge =
      waitingCharge(settings, settings.rateCard.waiting, {
        pickupSeconds: waited,
        dropoffSeconds: 0,
      })?.total.amount ?? 0n;
    pickupCharge += Number(charge);
    if (wasNotReady(booking, latePickupMinutes, now)) {
      notReady += 1;
      sellerFault += Number(charge);
    }
  }
  const prepOnTimePercent = percentOf(prepOnTime, promised.length);
  const notReadyPercent = percentOf(notReady, pickups);
  const avgWaitSeconds = meanOf(waits);
  return {
    sellerKey,
    name: latest.contactName.trim(),
    deliveries: bookings.length,
    pickups,
    readySignals,
    prepMeasured: promised.length,
    prepOnTime,
    prepOnTimePercent,
    avgPrepMinutes: meanOf(prepMinutes),
    avgPromisedMinutes: meanOf(promised),
    avgWaitSeconds,
    notReady,
    notReadyPercent,
    waitBeforeReadySeconds: waitBeforeReady,
    coldBreachesAtPickup: coldBreaches,
    sellerFaultChargeMinor: sellerFault,
    pickupChargeMinor: pickupCharge,
    currency: settings.currency,
    pickupRating: null,
    targets: {
      prepOnTime: stateOf(prepOnTimePercent, sla.prepOnTimeTargetPercent, true),
      notReady: stateOf(notReadyPercent, sla.notReadyMaxPercent, false),
      wait: stateOf(
        avgWaitSeconds === null ? null : avgWaitSeconds / 60,
        sla.waitTargetMinutes,
        false,
      ),
    },
  };
}

/** Most sellers one scorecard answers. */
export const MAX_SCORE_ROWS = 500;

/**
 * The scorecards of every seller of the bookings, the sellers with most orders not ready first
 * (then deliveries, then key), at most {@link MAX_SCORE_ROWS}; `sellerKey` keeps one seller.
 */
export function scorecards(
  bookings: readonly SellerBooking[],
  settings: ScoreSettings,
  now: Temporal.Instant,
  sellerKey?: string,
): SellerScore[] {
  const scores: SellerScore[] = [];
  for (const [key, group] of groupBySeller(bookings)) {
    if (sellerKey !== undefined && key !== sellerKey) continue;
    scores.push(scoreOf(key, group, settings, now));
  }
  return scores
    .sort(
      (a, b) =>
        b.notReady - a.notReady ||
        b.deliveries - a.deliveries ||
        (a.sellerKey < b.sellerKey ? -1 : a.sellerKey > b.sellerKey ? 1 : 0),
    )
    .slice(0, MAX_SCORE_ROWS);
}

/** A scorecard period: `[from, to)`, local `YYYY-MM-DD` days in the Market's zone. */
export interface ScorePeriod {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** The first day, `YYYY-MM-DD`. */
  readonly firstDay: string;
  /** The last day included, `YYYY-MM-DD`. */
  readonly lastDay: string;
}

/**
 * The week (Monday to Sunday, the Market's zone) holding `day` (`YYYY-MM-DD`), or the current
 * week when absent. A week that has not started is `scorecard.week-ahead`.
 */
export function weekOf(
  day: string | undefined,
  now: Temporal.Instant,
  timezone: string,
): ScorePeriod {
  const today = now.toZonedDateTimeISO(timezone).toPlainDate();
  let date: Temporal.PlainDate;
  try {
    date = day === undefined ? today : Temporal.PlainDate.from(day, { overflow: 'reject' });
  } catch {
    throw new DeliveryDomainError('validation.failed', 'week must be a date, YYYY-MM-DD');
  }
  const monday = date.subtract({ days: date.dayOfWeek - 1 });
  if (Temporal.PlainDate.compare(monday, today) > 0) {
    throw new DeliveryDomainError('scorecard.week-ahead', 'That week has not started yet');
  }
  const sunday = monday.add({ days: 6 });
  return {
    from: monday.toZonedDateTime({ timeZone: timezone }).toInstant(),
    to: monday.add({ days: 7 }).toZonedDateTime({ timeZone: timezone }).toInstant(),
    firstDay: monday.toString(),
    lastDay: sunday.toString(),
  };
}

const CSV_COLUMNS = [
  'seller',
  'deliveries',
  'pickups',
  'ready_signals',
  'prep_on_time_percent',
  'avg_prep_minutes',
  'avg_promised_minutes',
  'avg_wait_minutes',
  'not_ready',
  'not_ready_percent',
  'wait_before_ready_minutes',
  'cold_breaches_at_pickup',
  'seller_fault_waiting_charge_minor',
  'pickup_waiting_charge_minor',
  'currency',
  'pickup_rating',
] as const;

/** A CSV cell: quoted when needed; a leading formula sign is neutralised (CSV injection). */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/u.test(text)) text = `'${text}`;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The scorecards as CSV: one header line, one line per seller, CRLF line ends. */
export function scorecardCsv(scores: readonly SellerScore[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const score of scores) {
    lines.push(
      [
        score.name,
        score.deliveries,
        score.pickups,
        score.readySignals,
        score.prepOnTimePercent,
        score.avgPrepMinutes,
        score.avgPromisedMinutes,
        score.avgWaitSeconds === null ? null : Math.round(score.avgWaitSeconds / 60),
        score.notReady,
        score.notReadyPercent,
        Math.round(score.waitBeforeReadySeconds / 60),
        score.coldBreachesAtPickup,
        score.sellerFaultChargeMinor,
        score.pickupChargeMinor,
        score.currency,
        score.pickupRating,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

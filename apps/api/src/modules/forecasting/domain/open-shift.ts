import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { ForecastingDomainError } from './errors';
import { instantOf, MAX_OPEN_SHIFT_MINUTES, type ForecastSettings } from './forecast';

// Open shifts (handoff 100): a stretch of a local day in one service area that the forecast
// says is short of couriers, offered to gig couriers (contractors) to take. Taking one is a
// promise, not a contract: a courier may let it go until it starts, and nothing penalises a
// courier who does, or who does not turn up (Fair Work, handoff 89 rule 5). An admin creates
// one (from a gap, in one click) and may cancel it; it is never edited. Every rule here holds
// whoever calls the use case.

export const OPEN_SHIFT_STATUSES = ['open', 'cancelled'] as const;
export type OpenShiftStatus = (typeof OPEN_SHIFT_STATUSES)[number];

export const MIN_OPEN_SHIFT_MINUTES = 60;
export const MINUTE_STEP = 15;
/** The most couriers one open shift asks for. */
export const MAX_WANTED = 50;

export interface OpenShiftClaim {
  /** The courier's identity account id. */
  readonly courierAccountId: string;
  readonly claimedAt: Temporal.Instant;
}

export interface OpenShiftState {
  readonly id: Id<'OpenShift'>;
  readonly serviceAreaCode: string;
  /** The local day. */
  readonly date: string;
  /** Minutes after local midnight. */
  readonly startMinute: number;
  readonly minutes: number;
  /** How many couriers it asks for. */
  readonly wanted: number;
  readonly status: OpenShiftStatus;
  /** The couriers who took it and have not let it go. */
  readonly claims: readonly OpenShiftClaim[];
  /** The admin account that created it. */
  readonly createdBy: string;
  readonly createdAt: Temporal.Instant;
  readonly cancelledAt: Temporal.Instant | null;
  /** 1 when created; every change adds one. */
  readonly version: number;
}

const refuse = (code: string, message: string): never => {
  throw new ForecastingDomainError(code, message);
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^(\d{2}):(\d{2})$/;

/** A local date, strictly `YYYY-MM-DD` and a real day. */
export function parseDate(text: unknown): Temporal.PlainDate {
  if (typeof text !== 'string' || !DATE.test(text)) {
    return refuse('forecasting.date-invalid', 'A date is YYYY-MM-DD');
  }
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' });
  } catch {
    return refuse('forecasting.date-invalid', 'A date is YYYY-MM-DD');
  }
}

/** `HH:MM` on a quarter hour, as minutes after midnight. */
export function parseClock(text: unknown): number {
  const match = typeof text === 'string' ? CLOCK.exec(text) : null;
  const hours = Number(match?.[1]);
  const minutes = Number(match?.[2]);
  if (match === null || hours > 23 || minutes > 59 || minutes % MINUTE_STEP !== 0) {
    return refuse('forecasting.time-invalid', 'A time is HH:MM on a quarter hour');
  }
  return hours * 60 + minutes;
}

export interface NewOpenShift {
  readonly id: Id<'OpenShift'>;
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly wanted: number;
  readonly createdBy: string;
}

/**
 * A new open shift: on a day from today to the end of the forecast horizon, starting in the
 * future, 1 to 12 hours in quarter hours ending by midnight, for 1 to 50 couriers.
 */
export function createOpenShift(
  input: NewOpenShift,
  now: Temporal.Instant,
  timeZone: string,
  settings: ForecastSettings,
): OpenShiftState {
  const date = parseDate(input.date);
  const startMinute = parseClock(input.start);
  const { minutes, wanted } = input;
  if (
    !Number.isInteger(minutes) ||
    minutes < MIN_OPEN_SHIFT_MINUTES ||
    minutes > MAX_OPEN_SHIFT_MINUTES ||
    minutes % MINUTE_STEP !== 0 ||
    startMinute + minutes > 1440
  ) {
    refuse(
      'forecasting.time-invalid',
      'An open shift is 1 to 12 hours in quarter hours and ends by midnight',
    );
  }
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > MAX_WANTED) {
    refuse('forecasting.wanted-invalid', `An open shift asks for 1 to ${MAX_WANTED} couriers`);
  }
  const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
  const last = today.add({ days: settings.horizonDays - 1 });
  if (Temporal.PlainDate.compare(date, today) < 0 || Temporal.PlainDate.compare(date, last) > 0) {
    refuse('forecasting.date-invalid', 'An open shift falls within the forecast horizon');
  }
  if (Temporal.Instant.compare(instantOf(date.toString(), startMinute, timeZone), now) <= 0) {
    refuse('forecasting.open-shift.started', 'An open shift must start in the future');
  }
  return {
    id: input.id,
    serviceAreaCode: input.serviceAreaCode,
    date: date.toString(),
    startMinute,
    minutes,
    wanted,
    status: 'open',
    claims: [],
    createdBy: input.createdBy,
    createdAt: now,
    cancelledAt: null,
    version: 1,
  };
}

/** When the shift starts. */
export const startOf = (shift: OpenShiftState, timeZone: string): Temporal.Instant =>
  instantOf(shift.date, shift.startMinute, timeZone);

/** Whether the shift starts after `now`. */
export const notStarted = (shift: OpenShiftState, now: Temporal.Instant, timeZone: string) =>
  Temporal.Instant.compare(startOf(shift, timeZone), now) > 0;

/** An admin cancels an open shift that has not started; its takers stay on record. */
export function cancelOpenShift(
  shift: OpenShiftState,
  now: Temporal.Instant,
  timeZone: string,
): OpenShiftState {
  if (shift.status === 'cancelled') {
    return refuse('forecasting.open-shift.cancelled', 'The open shift is cancelled already');
  }
  if (!notStarted(shift, now, timeZone)) {
    return refuse('forecasting.open-shift.started', 'The open shift has started');
  }
  return { ...shift, status: 'cancelled', cancelledAt: now, version: shift.version + 1 };
}

/** What a claim checks of the courier (fleet's answer). */
export interface ClaimingCourier {
  readonly accountId: string;
  /** Only active contractors take open shifts; employees are planned (handoff 66). */
  readonly eligible: boolean;
  /** When this courier may take the shift (earlier booking by tier, handoff 98); absent: now. */
  readonly opensAt?: Temporal.Instant;
}

/**
 * When a courier of tier `rank` may take a new open shift (handoff 98: higher tiers book
 * earlier). `earlyMinutesByRank` is each tier's head start over the first (empty: no tiers, the
 * shift is open to all at once). The first tier waits the largest head start, but never past
 * half of the time from the shift's creation to its start, so a late gap still fills. Tiers come
 * from completed deliveries only (incentives), never from acceptance.
 */
export function opensFor(
  shift: OpenShiftState,
  rank: number,
  earlyMinutesByRank: readonly number[],
  timeZone: string,
): Temporal.Instant {
  if (earlyMinutesByRank.length === 0) return shift.createdAt;
  const hold = Math.max(...earlyMinutesByRank);
  const mine = earlyMinutesByRank[Math.min(Math.max(rank, 0), earlyMinutesByRank.length - 1)] ?? 0;
  const opens = shift.createdAt.add({ minutes: Math.max(hold - mine, 0) });
  const start = startOf(shift, timeZone);
  const halfway = shift.createdAt.add({
    milliseconds: Math.max(Math.floor(shift.createdAt.until(start).total('milliseconds') / 2), 0),
  });
  return Temporal.Instant.compare(opens, halfway) < 0 ? opens : halfway;
}

/**
 * A gig courier takes an open shift: open, not full, not taken by them already, before the
 * claim cut-off, and within their open shifts a day (`claimsThatDay` counts the others).
 */
export function claimOpenShift(
  shift: OpenShiftState,
  courier: ClaimingCourier,
  claimsThatDay: number,
  now: Temporal.Instant,
  timeZone: string,
  settings: ForecastSettings,
): OpenShiftState {
  if (!courier.eligible) {
    return refuse('forecasting.courier-not-eligible', 'Only active gig couriers take open shifts');
  }
  if (shift.status !== 'open') {
    return refuse('forecasting.open-shift.cancelled', 'The open shift is cancelled');
  }
  if (courier.opensAt !== undefined && Temporal.Instant.compare(now, courier.opensAt) < 0) {
    return refuse(
      'forecasting.open-shift.not-yet',
      'Couriers of a higher tier take this open shift first; try again later',
    );
  }
  const cutoff = startOf(shift, timeZone).subtract({
    minutes: settings.openShifts.claimCutoffMinutes,
  });
  if (Temporal.Instant.compare(now, cutoff) >= 0) {
    return refuse('forecasting.open-shift.closed', 'Taking this open shift has closed');
  }
  if (shift.claims.some((claim) => claim.courierAccountId === courier.accountId)) {
    return refuse('forecasting.open-shift.taken', 'You have taken this open shift already');
  }
  if (shift.claims.length >= shift.wanted) {
    return refuse('forecasting.open-shift.full', 'The open shift is full');
  }
  if (claimsThatDay >= settings.openShifts.maxPerCourierPerDay) {
    return refuse('forecasting.open-shift.day-limit', 'You have taken enough open shifts that day');
  }
  return {
    ...shift,
    claims: [...shift.claims, { courierAccountId: courier.accountId, claimedAt: now }],
    version: shift.version + 1,
  };
}

/** A courier lets an open shift go, without penalty, until it starts. */
export function releaseOpenShift(
  shift: OpenShiftState,
  accountId: string,
  now: Temporal.Instant,
  timeZone: string,
): OpenShiftState {
  if (!shift.claims.some((claim) => claim.courierAccountId === accountId)) {
    return refuse('forecasting.open-shift.not-taken', 'You have not taken this open shift');
  }
  if (!notStarted(shift, now, timeZone)) {
    return refuse('forecasting.open-shift.started', 'The open shift has started');
  }
  return {
    ...shift,
    claims: shift.claims.filter((claim) => claim.courierAccountId !== accountId),
    version: shift.version + 1,
  };
}

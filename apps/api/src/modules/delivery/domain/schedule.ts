import type { Temporal } from '@mondapac-drive/shared-kernel';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings, OperatingHours } from './market-settings';

export type DeliveryMode = 'on_demand' | 'scheduled';

/** The time span the customer was promised, as instants. */
export interface DeliveryWindow {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

export function assertWindowAllowed(
  window: DeliveryWindow,
  now: Temporal.Instant,
  scheduling: MarketDeliverySettings['scheduling'],
): void {
  const minutes = (from: Temporal.Instant, to: Temporal.Instant) =>
    (to.epochMilliseconds - from.epochMilliseconds) / 60_000;
  if (minutes(window.start, window.end) < scheduling.minWindowMinutes) {
    throw new DeliveryDomainError(
      'schedule.window-too-short',
      `A delivery window must be at least ${scheduling.minWindowMinutes} minutes`,
    );
  }
  if (minutes(now, window.start) < scheduling.minLeadMinutes) {
    throw new DeliveryDomainError(
      'schedule.too-soon',
      `A scheduled delivery must start at least ${scheduling.minLeadMinutes} minutes from now`,
    );
  }
  if (minutes(now, window.start) > scheduling.maxDaysAhead * 24 * 60) {
    throw new DeliveryDomainError(
      'schedule.too-far',
      `A scheduled delivery can be booked at most ${scheduling.maxDaysAhead} days ahead`,
    );
  }
}

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** The local date, weekday and `HH:MM` of an instant in a zone. */
function localOf(instant: Temporal.Instant, timeZone: string) {
  const local = instant.toZonedDateTimeISO(timeZone);
  return {
    date: local.toPlainDate().toString(),
    weekday: WEEKDAY_KEYS[local.dayOfWeek - 1]!,
    time: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
    // A window may end exactly at closing: 22:00:00 is "22:00", 22:00:30 is past it.
    exact: local.second === 0 && local.millisecond === 0,
  };
}

/**
 * Whether the Market takes a delivery (package 69): an on-demand one now, a scheduled one for
 * its whole window, inside one day's opening, in the Market's zone, and not on a closed date.
 * Without operating hours the Market is always open. Throws `schedule.closed`.
 */
export function assertOpen(
  hours: OperatingHours | undefined,
  timeZone: string,
  mode: DeliveryMode,
  now: Temporal.Instant,
  window?: DeliveryWindow,
): void {
  if (hours === undefined) return;
  const closed = (message: string): never => {
    throw new DeliveryDomainError('schedule.closed', message);
  };
  const start = localOf(mode === 'scheduled' && window ? window.start : now, timeZone);
  if (hours.closedDates.some((closedDate) => closedDate.date === start.date)) {
    closed('Deliveries are not taken on this date');
  }
  const day = hours.week[start.weekday];
  if (day === null) closed('Deliveries are not taken on this day');
  if (start.time < day!.open || start.time >= day!.close) {
    closed(`Deliveries are taken from ${day!.open} to ${day!.close}`);
  }
  if (mode === 'scheduled' && window) {
    const end = localOf(window.end, timeZone);
    const endsInside =
      end.date === start.date && (end.time < day!.close || (end.time === day!.close && end.exact));
    if (!endsInside) closed(`A delivery window must end by ${day!.close} the same day`);
  }
}

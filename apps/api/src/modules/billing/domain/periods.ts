import { Temporal } from '@mondapac-drive/shared-kernel';
import { BillingDomainError } from './errors';

// A statement's period, read in the Market's zone: a week starts on Monday at 00:00, a month on
// the 1st. The period is [start, end): `end` is the first day of the next one.

export const STATEMENT_PERIODS = ['week', 'month'] as const;
export type StatementPeriod = (typeof STATEMENT_PERIODS)[number];

export interface PeriodBounds {
  readonly period: StatementPeriod;
  /** The first day. */
  readonly start: Temporal.PlainDate;
  /** The day after the last (exclusive). */
  readonly end: Temporal.PlainDate;
}

/** The bounds of a period from its first day: a Monday for a week, the 1st for a month. */
export function periodBounds(period: StatementPeriod, start: Temporal.PlainDate): PeriodBounds {
  if (period === 'week') {
    if (start.dayOfWeek !== 1) {
      throw new BillingDomainError('statement.bad-period', 'A week starts on a Monday');
    }
    return { period, start, end: start.add({ weeks: 1 }) };
  }
  if (start.day !== 1) {
    throw new BillingDomainError('statement.bad-period', 'A month starts on the 1st');
  }
  return { period, start, end: start.add({ months: 1 }) };
}

/** The first instant after the period: the start of its `end` day in the zone. */
export function periodEndInstant(bounds: PeriodBounds, timezone: string): Temporal.Instant {
  return bounds.end.toZonedDateTime({ timeZone: timezone }).toInstant();
}

/** Whether the period is over at `now`: a statement may be issued only then. */
export function periodEnded(
  bounds: PeriodBounds,
  timezone: string,
  now: Temporal.Instant,
): boolean {
  return Temporal.Instant.compare(now, periodEndInstant(bounds, timezone)) >= 0;
}

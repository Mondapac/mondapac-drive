import { Temporal } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

/** A calendar month in the Market's time zone, `YYYY-MM`: what a statement covers. */
export type Period = string & { readonly __brand: 'Period' };

const PERIOD = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** Parses `YYYY-MM`, or null. */
export function parsePeriod(text: unknown): Period | null {
  if (typeof text !== 'string') return null;
  const match = PERIOD.exec(text);
  if (match === null) return null;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2999 ? (text as Period) : null;
}

/** The period an instant falls in, in `timeZone`. */
export function periodOf(instant: Temporal.Instant, timeZone: string): Period {
  const date = instant.toZonedDateTimeISO(timeZone);
  return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}` as Period;
}

/** The first instant of a period and the first instant after it, in `timeZone`. */
export function periodBounds(
  period: Period,
  timeZone: string,
): { readonly start: Temporal.Instant; readonly end: Temporal.Instant } {
  const month = Temporal.PlainYearMonth.from(period);
  const first = month.toPlainDate({ day: 1 });
  const start = first.toZonedDateTime({ timeZone }).toInstant();
  const end = first.add({ months: 1 }).toZonedDateTime({ timeZone }).toInstant();
  return { start, end };
}

/** The period after `period`. */
export function nextPeriod(period: Period): Period {
  return Temporal.PlainYearMonth.from(period).add({ months: 1 }).toString() as Period;
}

/** The periods from `from` to `to`, both included, oldest first. */
export function periodsBetween(from: Period, to: Period): Period[] {
  const periods: Period[] = [];
  let current = Temporal.PlainYearMonth.from(from);
  const last = Temporal.PlainYearMonth.from(to);
  while (Temporal.PlainYearMonth.compare(current, last) <= 0) {
    periods.push(current.toString() as Period);
    current = current.add({ months: 1 });
  }
  return periods;
}

/**
 * An instant given as an ISO-8601 instant (`2026-12-07T00:00:00Z`) or as a calendar day
 * (`2026-12-07`, the start of that day in the Market's time zone): admins think in days and the
 * panel does not know the Market's zone. Throws `validation.failed` for anything else.
 */
export function parseDayOrInstant(text: unknown, timeZone: string, path: string): Temporal.Instant {
  if (typeof text === 'string' && text.length <= 40) {
    try {
      if (DAY.test(text)) {
        return Temporal.PlainDate.from(text, { overflow: 'reject' })
          .toZonedDateTime({ timeZone })
          .toInstant();
      }
      return Temporal.Instant.from(text);
    } catch {
      // Falls through to the refusal below.
    }
  }
  throw new AgentsDomainError('validation.failed', `${path} must be an instant or YYYY-MM-DD`);
}

/** Whether `instant` falls on the same calendar day as `now`, or after it, in `timeZone`. */
export function isTodayOrLater(
  instant: Temporal.Instant,
  now: Temporal.Instant,
  timeZone: string,
): boolean {
  const today = now.toZonedDateTimeISO(timeZone).startOfDay().toInstant();
  return Temporal.Instant.compare(instant, today) >= 0;
}

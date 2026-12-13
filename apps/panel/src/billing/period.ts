import type { Period } from './types.ts';

// Calendar arithmetic on `YYYY-MM-DD` text. A period's days are the Market's calendar days, so no
// zone is applied to them: the date is read as UTC midnight only to count days.

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

function parse(ymd: string): Date | null {
  const match = YMD.exec(ymd);
  if (match === null) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === ymd ? date : null;
}

const text = (date: Date): string => date.toISOString().slice(0, 10);

/** Today's calendar day in the Market's zone, `YYYY-MM-DD`. */
export function todayIn(zone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
}

/** A week starts on a Monday and a month on the 1st; anything else is not a period start. */
export function isPeriodStart(period: Period, ymd: string): boolean {
  const date = parse(ymd);
  if (date === null) return false;
  return period === 'week' ? date.getUTCDay() === 1 : date.getUTCDate() === 1;
}

/** The day after a period's last day. */
export function periodEndOf(period: Period, start: string): string | null {
  const date = parse(start);
  if (date === null) return null;
  if (period === 'week') return text(new Date(date.getTime() + 7 * 86_400_000));
  return text(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)));
}

/** A period is open until its end day has come in the Market. */
export function periodIsOpen(periodEnd: string, today: string): boolean {
  return today < periodEnd;
}

/** The start of the latest period that has already ended: the usual one to settle. */
export function lastEndedStart(period: Period, today: string): string {
  const date = parse(today) ?? new Date(0);
  if (period === 'week') {
    const sinceMonday = (date.getUTCDay() + 6) % 7;
    return text(new Date(date.getTime() - (sinceMonday + 7) * 86_400_000));
  }
  return text(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)));
}

/** A period start or end as a date in the locale ("14 Dec 2026"); a bad value is shown as is. */
export function ymdToDate(ymd: string): Date | null {
  return parse(ymd);
}

/** The last day of a period (its exclusive end minus one day). */
export function lastDayOf(periodEnd: string): string {
  const date = parse(periodEnd);
  return date === null ? periodEnd : text(new Date(date.getTime() - 86_400_000));
}

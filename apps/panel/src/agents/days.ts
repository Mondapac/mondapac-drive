import { dateFormat } from '../shared/intl.ts';

/**
 * Today as YYYY-MM-DD in the holder's own zone (UTC when none, or one this runtime does not
 * know): the default first day of a rate or a referral, which the admin can change.
 */
export function todayIn(zone: string | null, now: Date): string {
  try {
    return dateFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: zone ?? 'UTC',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** A calendar day from the API ("2026-12-01") in the locale ("1 Dec 2026"); a bad one as is. */
export function formatDay(day: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(day);
  if (match === null) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

/** A period "1 Dec 2026 – 31 Dec 2026", or the one day when both ends match. */
export function formatPeriod(start: string, end: string, locale: string): string {
  return start === end
    ? formatDay(start, locale)
    : `${formatDay(start, locale)} – ${formatDay(end, locale)}`;
}

/** A period "2026-12" as "December 2026"; a bad one as is. */
export function formatMonth(period: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})$/u.exec(period);
  if (match === null) return period;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return dateFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** The month before `today` ("2026-12-06" -> "2026-11"), the usual month to close. */
export function monthBefore(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

/** The `count` months up to and including the month of `today`, oldest first. */
export function monthsUpTo(today: string, count: number): { from: string; to: string } {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const index = year * 12 + (month - 1) - (count - 1);
  const from = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  return { from, to: today.slice(0, 7) };
}

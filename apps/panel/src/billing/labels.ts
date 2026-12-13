import { dateFormat } from '../shared/intl.ts';
import { lastDayOf, ymdToDate } from './period.ts';
import type { Period } from './types.ts';

/** A calendar day (`YYYY-MM-DD`) in the locale ("14 Dec 2026"); no zone shifts it. */
export function dayText(ymd: string, locale: string): string {
  const date = ymdToDate(ymd);
  if (date === null) return ymd;
  return dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

/** "Week of 14 Dec 2026" or "December 2026". `weekOf` is the panel's sentence for the week. */
export function periodText(
  period: Period,
  start: string,
  locale: string,
  weekOf: (values: { date: string }) => string,
): string {
  if (period === 'week') return weekOf({ date: dayText(start, locale) });
  const date = ymdToDate(start);
  if (date === null) return start;
  return dateFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** "14 Dec 2026 to 20 Dec 2026": the first and last day of a period. */
export function rangeText(start: string, periodEnd: string, locale: string): string {
  return `${dayText(start, locale)} – ${dayText(lastDayOf(periodEnd), locale)}`;
}

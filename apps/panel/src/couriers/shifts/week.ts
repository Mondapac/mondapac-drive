// Pure helpers of the shift plan screens: dates are `YYYY-MM-DD` strings in the Market's zone and
// are only ever shifted as calendar days (UTC arithmetic on the date part), so no time zone or
// "now" enters here. Clock times are `HH:MM`.

import { dateFormat } from '../../shared/intl.ts';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86_400_000;

function utcOf(date: string): number | null {
  const match = DATE.exec(date);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  return back.getUTCFullYear() === year &&
    back.getUTCMonth() === month - 1 &&
    back.getUTCDate() === day
    ? ms
    : null;
}

/** Whether the text is a real calendar day that is a Monday. */
export function isMonday(date: string): boolean {
  const ms = utcOf(date);
  return ms !== null && new Date(ms).getUTCDay() === 1;
}

/** The date `days` calendar days from `date` (negative: before); null for a bad date. */
export function addDays(date: string, days: number): string | null {
  const ms = utcOf(date);
  return ms === null ? null : new Date(ms + days * DAY_MS).toISOString().slice(0, 10);
}

/** "Mon 12 Oct" in the locale, from the calendar day itself (no zone shift). */
export function dayLabel(date: string, locale: string): string {
  const ms = utcOf(date);
  if (ms === null) return date;
  return dateFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(ms);
}

/** The weekday's full name for a screen reader ("Monday 12 October"). */
export function longDayLabel(date: string, locale: string): string {
  const ms = utcOf(date);
  if (ms === null) return date;
  return dateFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(ms);
}

/** "8:00 am" (or "08:00") for a `HH:MM` clock time, in the locale's own style. */
export function clockLabel(clock: string, locale: string): string {
  const match = CLOCK.exec(clock);
  if (match === null) return clock;
  return dateFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(
    Date.UTC(1970, 0, 1, Number(match[1]), Number(match[2])),
  );
}

export function minutesOf(clock: string): number | null {
  const match = CLOCK.exec(clock);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/** The end of a shift as a clock label; a shift that ends at midnight reads "12:00 am". */
export function endClock(start: string, minutes: number, locale: string): string {
  const from = minutesOf(start);
  if (from === null) return start;
  const end = from + minutes;
  const hh = String(Math.floor(end / 60) % 24).padStart(2, '0');
  const mm = String(end % 60).padStart(2, '0');
  return clockLabel(`${hh}:${mm}`, locale);
}

/** A shift must start and end on its day: start + length <= 24:00. */
export function fitsInDay(start: string, minutes: number): boolean {
  const from = minutesOf(start);
  return from !== null && from % 15 === 0 && from + minutes <= 1440;
}

/** Lengths the dialog offers: 1 to 12 hours in half hours, plus the shift's own if it is odd. */
export function lengthOptions(current: number | null): readonly number[] {
  const list: number[] = [];
  for (let minutes = 60; minutes <= 720; minutes += 30) list.push(minutes);
  if (current !== null && !list.includes(current) && current >= 60 && current <= 720) {
    list.push(current);
    list.sort((a, b) => a - b);
  }
  return list;
}

/** The hours the coverage chart shows: the working day, widened to any hour with a figure. */
export function chartHours(
  hours: readonly { readonly hour: number; readonly planned: number; readonly expected: number }[],
): readonly { readonly hour: number; readonly planned: number; readonly expected: number }[] {
  let low = 6;
  let high = 21;
  for (const entry of hours) {
    if (entry.planned > 0 || entry.expected > 0) {
      low = Math.min(low, entry.hour);
      high = Math.max(high, entry.hour);
    }
  }
  return hours.filter((entry) => entry.hour >= low && entry.hour <= high);
}

/** The hour as a short clock label ("9 am"). */
export function hourLabel(hour: number, locale: string): string {
  return dateFormat(locale, { hour: 'numeric', timeZone: 'UTC' }).format(
    Date.UTC(1970, 0, 1, hour),
  );
}

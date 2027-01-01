import type { CourierOpenShift } from './schemas';

/** `HH:MM` plus minutes, and whether it runs past midnight. */
export function shiftEnd(start: string, minutes: number): { end: string; nextDay: boolean } {
  const [h = 0, m = 0] = start.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const inDay = total % 1440;
  const pad = (n: number) => String(n).padStart(2, '0');
  return { end: `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`, nextDay: total >= 1440 };
}

/** Places left on a shift (never below zero). */
export const placesLeft = (shift: CourierOpenShift) => Math.max(0, shift.wanted - shift.taken);

/** The shifts by day, days in order and each day's shifts by start time. */
export function byDay(
  shifts: readonly CourierOpenShift[],
): { date: string; shifts: CourierOpenShift[] }[] {
  const days = new Map<string, CourierOpenShift[]>();
  for (const shift of [...shifts].sort((a, b) =>
    `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`),
  )) {
    const list = days.get(shift.date) ?? [];
    list.push(shift);
    days.set(shift.date, list);
  }
  return [...days.entries()].map(([date, list]) => ({ date, shifts: list }));
}

/** A `YYYY-MM-DD` day as the courier reads it ("Friday 2 January"), whatever the phone's zone. */
export function dayLabel(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(Date.parse(`${date}T12:00:00Z`));
}

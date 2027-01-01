import { Temporal } from '@mondapac-drive/shared-kernel';

/**
 * When a campaign counts (handoff 98): local days `from` to `to` (both included), optionally
 * only some ISO weekdays, and optionally only a daily clock window `[dailyFrom, dailyTo)` in
 * minutes after local midnight (never over midnight).
 */
export interface Schedule {
  readonly from: string;
  readonly to: string;
  readonly dailyFrom: number | null;
  readonly dailyTo: number | null;
  /** ISO weekdays 1..7; empty for every day. */
  readonly weekdays: readonly number[];
}

/** A local moment: the Market's day and minute after its midnight. */
export interface LocalMoment {
  readonly date: string;
  readonly minute: number;
}

export function localMoment(instant: Temporal.Instant, timeZone: string): LocalMoment {
  const local = instant.toZonedDateTimeISO(timeZone);
  return { date: local.toPlainDate().toString(), minute: local.hour * 60 + local.minute };
}

const weekdayOf = (date: string): number => Temporal.PlainDate.from(date).dayOfWeek;

/** Whether the schedule counts on this local day (dates and weekdays). */
export function countsOnDay(schedule: Schedule, date: string): boolean {
  if (date < schedule.from || date > schedule.to) return false;
  return schedule.weekdays.length === 0 || schedule.weekdays.includes(weekdayOf(date));
}

/** Whether the schedule counts at this local moment (day, weekday and daily window). */
export function countsAt(schedule: Schedule, moment: LocalMoment): boolean {
  if (!countsOnDay(schedule, moment.date)) return false;
  if (schedule.dailyFrom === null || schedule.dailyTo === null) return true;
  return moment.minute >= schedule.dailyFrom && moment.minute < schedule.dailyTo;
}

/** The days the schedule counts on, in order (at most the campaign's length). */
export function scheduleDays(schedule: Schedule): string[] {
  const days: string[] = [];
  const last = Temporal.PlainDate.from(schedule.to);
  for (
    let day = Temporal.PlainDate.from(schedule.from);
    Temporal.PlainDate.compare(day, last) <= 0;
    day = day.add({ days: 1 })
  ) {
    const text = day.toString();
    if (countsOnDay(schedule, text)) days.push(text);
  }
  return days;
}

/** The instant of a local day's minute (minute 1440 is the next midnight). */
export function instantOf(date: string, minute: number, timeZone: string): Temporal.Instant {
  return Temporal.PlainDate.from(date)
    .toZonedDateTime({ timeZone })
    .add({ minutes: minute })
    .toInstant();
}

/** The daily window of a day as instants: the whole day without a window. */
export function windowOf(
  schedule: Schedule,
  date: string,
  timeZone: string,
): { readonly start: Temporal.Instant; readonly end: Temporal.Instant } {
  const from = schedule.dailyFrom ?? 0;
  const to = schedule.dailyTo ?? 1440;
  return { start: instantOf(date, from, timeZone), end: instantOf(date, to, timeZone) };
}

/** `HH:MM` to minutes after midnight, or undefined. */
export function parseClock(text: string): number | undefined {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (match === null) return text === '24:00' ? 1440 : undefined;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes after midnight as `HH:MM`. */
export function clockText(minute: number): string {
  const hours = Math.floor(minute / 60);
  return `${String(hours).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

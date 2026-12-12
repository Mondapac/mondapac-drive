import type { CourierShiftPlan, PlannedShift } from '../api/schemas';

type Week = CourierShiftPlan['weeks'][number];

/** The calendar date (`YYYY-MM-DD`) it is in `timeZone` at `nowMs`: the Market's today. */
export function dateIn(nowMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(nowMs);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Minutes after midnight of `HH:MM`. */
export function minutesOf(clock: string): number {
  const [hours = '0', minutes = '0'] = clock.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** A time of day as the Market's locale writes it; `minutes` may be 1440 (the end of the day). */
export function formatTimeOfDay(minutes: number, locale: string): string {
  // The plan's times are already wall-clock times in the Market's zone: UTC only carries them.
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(Date.UTC(2000, 0, 1, 0, minutes));
}

/** `9:00 am – 5:00 pm` for a planned shift, in the Market's locale. */
export function formatShiftRange(shift: PlannedShift, locale: string): string {
  const start = minutesOf(shift.start);
  return `${formatTimeOfDay(start, locale)} – ${formatTimeOfDay(start + shift.minutes, locale)}`;
}

/** A plan date such as `Mon 7 Dec`, in the Market's locale. */
export function formatPlanDate(date: string, locale: string): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(Date.UTC(year, month - 1, day));
}

/** The courier's shifts of a week, earliest first. */
export function shiftsOf(week: Week): readonly PlannedShift[] {
  return [...week.shifts].sort((a, b) => a.date.localeCompare(b.date));
}

/** Today's shift in the published plan, if the courier has one. */
export function shiftOn(plan: CourierShiftPlan, date: string): PlannedShift | null {
  for (const week of plan.weeks) {
    const found = week.shifts.find((shift) => shift.date === date);
    if (found) return found;
  }
  return null;
}

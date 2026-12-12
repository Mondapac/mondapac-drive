import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import type { CourierState } from './courier-state';
import type { DemandHour } from './delivery-activity';
import { FleetDomainError } from './errors';

// Shift plans of employed couriers (handoff 66). A shift is one per courier per local day: it
// starts and ends on that day, in 15-minute steps, 1 to 12 hours long. Dates are the Market's
// local calendar days (`YYYY-MM-DD`), clock times minutes after local midnight, the zone is the
// Market's `timezone`. Every rule here holds whoever calls the use case.

export const MINUTE_STEP = 15;
export const MIN_SHIFT_MINUTES = 60;
export const MAX_SHIFT_MINUTES = 720;
export const MINUTES_PER_DAY = 1440;
/** The weeks of past demand the expected demand averages. */
export const DEMAND_WEEKS = 4;

/** One planned shift as stored. */
export interface PlannedShiftState {
  readonly id: Id<'PlannedShift'>;
  readonly courierId: Id<'Courier'>;
  /** The local day. */
  readonly date: string;
  /** Minutes after local midnight. */
  readonly startMinute: number;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId: Id<'Vehicle'> | null;
  /** 1 when created; every replacement adds one. */
  readonly version: number;
}

/** What a published week keeps of a shift: ids, times and areas only. */
export interface PublishedShift {
  readonly id: string;
  readonly courierId: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId: string | null;
}

const refuse = (code: string, message: string): never => {
  throw new FleetDomainError(code, message);
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A local date, strictly `YYYY-MM-DD` and a real day. */
export function parseDate(
  text: string,
  code = 'fleet.shift-plan.date-invalid',
): Temporal.PlainDate {
  if (typeof text !== 'string' || !DATE.test(text)) return refuse(code, 'A date is YYYY-MM-DD');
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' });
  } catch {
    return refuse(code, 'A date is YYYY-MM-DD');
  }
}

/** A week: the date of its Monday. */
export function parseWeek(text: string): Temporal.PlainDate {
  const date = parseDate(text, 'fleet.shift-plan.week-invalid');
  if (date.dayOfWeek !== 1) {
    return refuse('fleet.shift-plan.week-invalid', 'A week is named by its Monday');
  }
  return date;
}

/** The Monday of the week that holds `date`. */
export function mondayOf(date: Temporal.PlainDate): Temporal.PlainDate {
  return date.subtract({ days: date.dayOfWeek - 1 });
}

/** The Market's local today. */
export function localToday(now: Temporal.Instant, timeZone: string): Temporal.PlainDate {
  return now.toZonedDateTimeISO(timeZone).toPlainDate();
}

/** The seven dates of a week, Monday first. */
export function weekDays(week: Temporal.PlainDate): Temporal.PlainDate[] {
  return Array.from({ length: 7 }, (_, offset) => week.add({ days: offset }));
}

/** A week is past once its Sunday is before today: edits are refused. */
export function isWeekPast(week: Temporal.PlainDate, today: Temporal.PlainDate): boolean {
  return Temporal.PlainDate.compare(week.add({ days: 6 }), today) < 0;
}

/** How far ahead a shift may be planned: 8 weeks from today (Hassan L5 on package 66). */
export const PLAN_HORIZON_DAYS = 56;

/** Refuses a date beyond the planning horizon. */
export function checkWithinHorizon(date: Temporal.PlainDate, today: Temporal.PlainDate): void {
  if (Temporal.PlainDate.compare(date, today.add({ days: PLAN_HORIZON_DAYS })) > 0) {
    refuse(
      'fleet.shift-plan.date-invalid',
      `Shifts are planned at most ${PLAN_HORIZON_DAYS} days ahead`,
    );
  }
}

export const isDatePast = (date: Temporal.PlainDate, today: Temporal.PlainDate): boolean =>
  Temporal.PlainDate.compare(date, today) < 0;

/** `HH:MM` to minutes after midnight; a multiple of 15, 00:00 to 23:45. */
export function parseClock(text: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof text === 'string' ? text : '');
  if (match === null) return refuse('fleet.shift-plan.time-invalid', 'A start is HH:MM');
  const minute = Number(match[1]) * 60 + Number(match[2]);
  if (minute % MINUTE_STEP !== 0) {
    return refuse(
      'fleet.shift-plan.time-invalid',
      `A start is a multiple of ${MINUTE_STEP} minutes`,
    );
  }
  return minute;
}

export function formatClock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** The shift's times: 15-minute steps, 60 to 720 minutes, ending by 24:00. */
export function checkTimes(startMinute: number, minutes: number): void {
  const valid =
    Number.isInteger(startMinute) &&
    Number.isInteger(minutes) &&
    startMinute >= 0 &&
    startMinute % MINUTE_STEP === 0 &&
    minutes >= MIN_SHIFT_MINUTES &&
    minutes <= MAX_SHIFT_MINUTES &&
    minutes % MINUTE_STEP === 0;
  if (!valid) {
    refuse(
      'fleet.shift-plan.time-invalid',
      `A shift is ${MIN_SHIFT_MINUTES} to ${MAX_SHIFT_MINUTES} minutes in ${MINUTE_STEP}-minute steps`,
    );
  }
  if (startMinute + minutes > MINUTES_PER_DAY) {
    refuse('fleet.shift-plan.time-invalid', 'A shift ends by 24:00 of its day');
  }
}

/** Whether a courier may be planned: an active employee. */
export const isPlannable = (courier: CourierState): boolean =>
  courier.status === 'active' && courier.employmentType === 'employee';

function requirePlannable(courier: CourierState): void {
  if (courier.status !== 'active') {
    refuse('fleet.courier.not-active', `Not allowed for a courier who is ${courier.status}`);
  }
  if (courier.employmentType !== 'employee') {
    refuse('fleet.shift-plan.not-employed', 'Only employed couriers have planned shifts');
  }
}

/** What the rules need from the outside world. */
export interface PlanContext {
  /** The Market's local today. */
  readonly today: Temporal.PlainDate;
  readonly hasServiceArea: (code: string) => boolean;
}

export interface ShiftInput {
  readonly date: string;
  readonly startMinute: number;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId: Id<'Vehicle'> | null;
}

/**
 * Sets a courier's shift of one day (creates it, or replaces `existing`, adding one to its
 * version). The day is not past, the courier an active employee, the area one of the Market's and
 * the vehicle one of the courier's active vehicles.
 */
export function planShift(
  courier: CourierState,
  input: ShiftInput,
  context: PlanContext,
  ids: { readonly next: () => Id<'PlannedShift'> },
  existing?: PlannedShiftState,
): PlannedShiftState {
  const date = parseDate(input.date);
  checkTimes(input.startMinute, input.minutes);
  if (isDatePast(date, context.today)) {
    refuse('fleet.shift-plan.past', 'A day that has begun cannot be planned any more');
  }
  checkWithinHorizon(date, context.today);
  requirePlannable(courier);
  if (!context.hasServiceArea(input.serviceAreaCode)) {
    refuse('fleet.service-area.unknown', 'The Market has no such service area');
  }
  if (
    input.vehicleId !== null &&
    !courier.vehicles.some((vehicle) => vehicle.id === input.vehicleId && vehicle.active)
  ) {
    refuse('fleet.vehicle.not-found', 'No such active vehicle of the courier');
  }
  return {
    id: existing?.id ?? ids.next(),
    courierId: courier.id,
    date: date.toString(),
    startMinute: input.startMinute,
    minutes: input.minutes,
    serviceAreaCode: input.serviceAreaCode,
    vehicleId: input.vehicleId,
    version: (existing?.version ?? 0) + 1,
  };
}

/** A shift may be removed while its day is not past. */
export function checkRemovable(shift: PlannedShiftState, today: Temporal.PlainDate): void {
  if (isDatePast(parseDate(shift.date), today)) {
    refuse('fleet.shift-plan.past', 'A day that has begun cannot be changed any more');
  }
}

export interface CopiedWeek {
  /** The new shifts, in the target week. */
  readonly shifts: PlannedShiftState[];
  /** Source shifts not copied. */
  readonly skipped: number;
}

/**
 * Copies a week's shifts to another week, for courier-days still empty there. Skips shifts of
 * couriers no longer active employees, of days already past, of an area the Market no longer has,
 * and of courier-days that already have a shift; a vehicle no longer active is dropped.
 */
export function copyWeek(
  source: readonly PlannedShiftState[],
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
  couriers: ReadonlyMap<string, CourierState>,
  occupied: ReadonlySet<string>,
  context: PlanContext,
  ids: { readonly next: () => Id<'PlannedShift'> },
): CopiedWeek {
  if (Temporal.PlainDate.compare(from, to) === 0) {
    refuse('fleet.shift-plan.week-invalid', 'Copy a week to another week');
  }
  checkWithinHorizon(to, context.today);
  const offset = from.until(to, { largestUnit: 'days' }).days;
  const shifts: PlannedShiftState[] = [];
  const taken = new Set(occupied);
  let skipped = 0;
  for (const shift of source) {
    const courier = couriers.get(shift.courierId);
    const date = parseDate(shift.date).add({ days: offset });
    const key = `${shift.courierId}|${date.toString()}`;
    if (
      courier === undefined ||
      !isPlannable(courier) ||
      isDatePast(date, context.today) ||
      !context.hasServiceArea(shift.serviceAreaCode) ||
      taken.has(key)
    ) {
      skipped += 1;
      continue;
    }
    taken.add(key);
    const vehicleStillActive =
      shift.vehicleId !== null &&
      courier.vehicles.some((vehicle) => vehicle.id === shift.vehicleId && vehicle.active);
    shifts.push({
      id: ids.next(),
      courierId: shift.courierId,
      date: date.toString(),
      startMinute: shift.startMinute,
      minutes: shift.minutes,
      serviceAreaCode: shift.serviceAreaCode,
      vehicleId: vehicleStillActive ? shift.vehicleId : null,
      version: 1,
    });
  }
  return { shifts, skipped };
}

/** What couriers see of a week once published: ids, times and areas. */
export function publishedShiftOf(shift: PlannedShiftState): PublishedShift {
  return {
    id: shift.id,
    courierId: shift.courierId,
    date: shift.date,
    start: formatClock(shift.startMinute),
    minutes: shift.minutes,
    serviceAreaCode: shift.serviceAreaCode,
    vehicleId: shift.vehicleId,
  };
}

/** The instant a shift starts, in the Market's zone (for the audit trail). */
export function shiftStartInstant(
  shift: { readonly date: string; readonly startMinute: number },
  timeZone: string,
): Temporal.Instant {
  return parseDate(shift.date)
    .toPlainDateTime({ hour: Math.floor(shift.startMinute / 60), minute: shift.startMinute % 60 })
    .toZonedDateTime(timeZone, { disambiguation: 'compatible' })
    .toInstant();
}

/** The instant a local date starts in the Market's zone. */
export function dayStartInstant(date: Temporal.PlainDate, timeZone: string): Temporal.Instant {
  return date.toZonedDateTime(timeZone).toInstant();
}

export interface HourCoverage {
  readonly hour: number;
  readonly planned: number;
  readonly expected: number;
}

export interface DayCoverage {
  readonly date: string;
  readonly hours: readonly HourCoverage[];
}

/** Whether a shift is on duty for any part of local hour `hour` (0..23) of its day. */
export function overlapsHour(
  shift: Pick<PlannedShiftState, 'startMinute' | 'minutes'>,
  hour: number,
) {
  return shift.startMinute < (hour + 1) * 60 && shift.startMinute + shift.minutes > hour * 60;
}

/**
 * Bookings per local day and hour from the UTC-hour counts: each hour's start instant is
 * converted to the Market's local date and hour, so a day with a changed clock buckets correctly
 * (a skipped hour has none, a repeated one sums both).
 */
export function localDemand(rows: readonly DemandHour[], timeZone: string): Map<string, number> {
  const buckets = new Map<string, number>();
  for (const row of rows) {
    const local = row.hourStart.toZonedDateTimeISO(timeZone);
    const key = `${local.toPlainDate().toString()}|${local.hour}`;
    buckets.set(key, (buckets.get(key) ?? 0) + row.bookings);
  }
  return buckets;
}

/**
 * Expected bookings of one local day and hour: the mean of the same weekday and hour over the 4
 * weeks before it (a week with no booking counts as zero), to one decimal.
 */
export function expectedBookings(
  demand: ReadonlyMap<string, number>,
  date: Temporal.PlainDate,
  hour: number,
): number {
  let total = 0;
  for (let week = 1; week <= DEMAND_WEEKS; week += 1) {
    total += demand.get(`${date.subtract({ weeks: week }).toString()}|${hour}`) ?? 0;
  }
  return Math.round((total / DEMAND_WEEKS) * 10) / 10;
}

/** Planned couriers and expected bookings per day and hour of a week. */
export function coverageOf(
  days: readonly Temporal.PlainDate[],
  shifts: readonly PlannedShiftState[],
  demand: ReadonlyMap<string, number>,
): DayCoverage[] {
  return days.map((day) => {
    const date = day.toString();
    const ofDay = shifts.filter((shift) => shift.date === date);
    return {
      date,
      hours: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        planned: ofDay.filter((shift) => overlapsHour(shift, hour)).length,
        expected: expectedBookings(demand, day, hour),
      })),
    };
  });
}

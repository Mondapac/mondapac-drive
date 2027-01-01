import { Temporal } from '@mondapac-drive/shared-kernel';

// The demand forecast and its shift suggestions (handoff 100). Pure: dates are the Market's local
// days (`YYYY-MM-DD`), times minutes after local midnight, demand is counted in quarters of an
// hour (0..95) of a local day. A forecast slot is one or more quarters (15, 30 or 60 minutes).
//
// Seasonal forecast: a slot's expected bookings are the weighted mean of the same weekday and
// slot over the recent weeks (each older week counts `recencyPercent` of the week after it),
// with each past day's count divided by its event percent and the result multiplied by the
// target day's. With fewer weeks of data than `minHistoryWeeks`, the simple baseline is used:
// the mean of the same slot over every past day read, whatever its weekday. With no data at all
// nothing is expected.

export const QUARTER_MINUTES = 15;
export const QUARTERS_PER_DAY = 96;
export const MINUTES_PER_DAY = 1440;

/** The settings a forecast is made with (the Market's `forecasting` section). */
export interface ForecastSettings {
  readonly state: ForecastState;
  readonly horizonDays: number;
  readonly slotMinutes: number;
  readonly historyWeeks: number;
  readonly minHistoryWeeks: number;
  readonly recencyPercent: number;
  readonly deliveriesPerCourierHour: number;
  readonly bufferPercent: number;
  readonly minCouriers: number;
  readonly events: readonly ForecastEvent[];
  readonly openShifts: {
    readonly minMinutes: number;
    readonly maxPerCourierPerDay: number;
    readonly claimCutoffMinutes: number;
  };
  readonly accuracyDays: number;
}

export const FORECAST_STATES = ['off', 'shadow', 'on'] as const;
export type ForecastState = (typeof FORECAST_STATES)[number];

/** A promotion or holiday: the day's demand as a percent of a usual day. */
export interface ForecastEvent {
  readonly date: string;
  readonly label: string;
  readonly percent: number;
}

/** Bookings of one area counted in one quarter of one local day. */
export interface DemandCount {
  readonly date: string;
  readonly quarter: number;
  readonly count: number;
}

export type ForecastMethod = 'seasonal' | 'baseline' | 'none';

export interface SlotForecast {
  /** Minutes after local midnight. */
  readonly startMinute: number;
  /** Expected bookings, one decimal. */
  readonly expected: number;
}

export interface DayForecast {
  readonly date: string;
  /** The day's promotion or holiday, if any. */
  readonly event: ForecastEvent | null;
  readonly slots: readonly SlotForecast[];
}

export interface AreaForecast {
  readonly method: ForecastMethod;
  /** Whole weeks of data before today (capped at `historyWeeks`). */
  readonly weeksOfData: number;
  readonly days: readonly DayForecast[];
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The quarters in one slot. */
export const quartersPerSlot = (slotMinutes: number): number => slotMinutes / QUARTER_MINUTES;

/** The slots of a day. */
export const slotsPerDay = (slotMinutes: number): number => MINUTES_PER_DAY / slotMinutes;

/** `HH:MM` of minutes after midnight. */
export function clockOf(minute: number): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** The local day and quarter of an instant in a time zone. */
export function quarterOf(
  at: Temporal.Instant,
  timeZone: string,
): { readonly date: string; readonly quarter: number } {
  const local = at.toZonedDateTimeISO(timeZone);
  return {
    date: local.toPlainDate().toString(),
    quarter: Math.floor((local.hour * 60 + local.minute) / QUARTER_MINUTES),
  };
}

/** The instant a local day's minute starts (a gap at a clock change moves forward). */
export function instantOf(date: string, minute: number, timeZone: string): Temporal.Instant {
  const day = Temporal.PlainDate.from(date);
  return day
    .toPlainDateTime({ hour: Math.floor(minute / 60), minute: minute % 60 })
    .toZonedDateTime(timeZone, { disambiguation: 'compatible' })
    .toInstant();
}

/** The percent of a date from the event list (100 when no event names it). */
function percentOf(events: ReadonlyMap<string, ForecastEvent>, date: string): number {
  return events.get(date)?.percent ?? 100;
}

/** Counts by date, then by slot index. */
function countsBySlot(
  history: readonly DemandCount[],
  slotMinutes: number,
): Map<string, Map<number, number>> {
  const perSlot = quartersPerSlot(slotMinutes);
  const result = new Map<string, Map<number, number>>();
  for (const row of history) {
    if (row.quarter < 0 || row.quarter >= QUARTERS_PER_DAY || row.count <= 0) continue;
    const slot = Math.floor(row.quarter / perSlot);
    const day = result.get(row.date) ?? new Map<number, number>();
    day.set(slot, (day.get(slot) ?? 0) + row.count);
    result.set(row.date, day);
  }
  return result;
}

export interface ForecastInput {
  /** The Market's local today: the first day forecast; history is the days before it. */
  readonly today: Temporal.PlainDate;
  /** The first local day with any booking in the area, or null when it has none. */
  readonly firstDemandDate: Temporal.PlainDate | null;
  /** The area's bookings counted per quarter of the days read. */
  readonly history: readonly DemandCount[];
  readonly settings: ForecastSettings;
}

/** The first day of history a forecast reads. */
export function historyStart(today: Temporal.PlainDate, settings: ForecastSettings) {
  return today.subtract({ days: settings.historyWeeks * 7 });
}

/** Whole weeks of data before today, from the first booking, at most `historyWeeks`. */
export function weeksOfData(
  today: Temporal.PlainDate,
  firstDemandDate: Temporal.PlainDate | null,
  historyWeeks: number,
): number {
  if (firstDemandDate === null) return 0;
  const days = firstDemandDate.until(today, { largestUnit: 'days' }).days;
  return Math.max(0, Math.min(historyWeeks, Math.floor(days / 7)));
}

/** The forecast of one area for `horizonDays` days from today. */
export function forecastArea(input: ForecastInput): AreaForecast {
  const { today, settings } = input;
  const events = new Map(settings.events.map((event) => [event.date, event]));
  const slots = slotsPerDay(settings.slotMinutes);
  const counts = countsBySlot(input.history, settings.slotMinutes);
  const weeks = weeksOfData(today, input.firstDemandDate, settings.historyWeeks);
  const firstDay = input.firstDemandDate;
  const method: ForecastMethod =
    firstDay === null || Temporal.PlainDate.compare(firstDay, today) >= 0
      ? 'none'
      : weeks >= settings.minHistoryWeeks
        ? 'seasonal'
        : 'baseline';

  // A past day's count of a slot, as on a usual day: divided by the day's event percent. A day
  // of 0 percent (closed) says nothing about a usual day and is left out (null).
  const usual = (date: string, slot: number): number | null => {
    const percent = percentOf(events, date);
    if (percent === 0) return null;
    return ((counts.get(date)?.get(slot) ?? 0) * 100) / percent;
  };

  const baseline = (): number[] => {
    const from = historyStart(today, settings);
    const start =
      firstDay !== null && Temporal.PlainDate.compare(firstDay, from) > 0 ? firstDay : from;
    const sums = new Array<number>(slots).fill(0);
    let days = 0;
    for (let day = start; Temporal.PlainDate.compare(day, today) < 0; day = day.add({ days: 1 })) {
      if (percentOf(events, day.toString()) === 0) continue;
      days += 1;
      for (let slot = 0; slot < slots; slot += 1) {
        sums[slot] = (sums[slot] ?? 0) + (usual(day.toString(), slot) ?? 0);
      }
    }
    return sums.map((sum) => (days === 0 ? 0 : sum / days));
  };
  const flat = method === 'baseline' ? baseline() : [];

  const seasonal = (target: Temporal.PlainDate, slot: number): number => {
    // The latest same weekday before today, then a week earlier each time.
    const back = (today.dayOfWeek - target.dayOfWeek + 7) % 7 || 7;
    const latest = today.subtract({ days: back });
    const ratio = settings.recencyPercent / 100;
    let weighted = 0;
    let weights = 0;
    for (let k = 0; k < weeks; k += 1) {
      const weight = k === 0 ? 1 : ratio ** k;
      if (weight === 0) break;
      const value = usual(latest.subtract({ weeks: k }).toString(), slot);
      if (value === null) continue;
      weighted += weight * value;
      weights += weight;
    }
    return weights === 0 ? 0 : weighted / weights;
  };

  const days: DayForecast[] = [];
  for (let offset = 0; offset < settings.horizonDays; offset += 1) {
    const date = today.add({ days: offset });
    const event = events.get(date.toString()) ?? null;
    const factor = (event?.percent ?? 100) / 100;
    const daySlots: SlotForecast[] = [];
    for (let slot = 0; slot < slots; slot += 1) {
      const base =
        method === 'seasonal' ? seasonal(date, slot) : method === 'baseline' ? flat[slot] : 0;
      daySlots.push({
        startMinute: slot * settings.slotMinutes,
        expected: round1((base ?? 0) * factor),
      });
    }
    days.push({ date: date.toString(), event, slots: daySlots });
  }
  return { method, weeksOfData: weeks, days };
}

/**
 * Couriers suggested for a slot's expected bookings: the bookings per hour over the deliveries
 * one courier carries in an hour, with the buffer, rounded up; at least `minCouriers` when any
 * booking is expected, none when none is.
 */
export function suggestedCouriers(expected: number, settings: ForecastSettings): number {
  if (expected <= 0) return 0;
  const perHour = (expected * 60) / settings.slotMinutes;
  const need = (perHour / settings.deliveriesPerCourierHour) * (1 + settings.bufferPercent / 100);
  // A hair under a whole number from floating point is that whole number.
  return Math.max(settings.minCouriers, Math.ceil(need - 1e-9));
}

/** A stretch of a local day someone works: a planned shift or a taken open shift. */
export interface CoverSpan {
  readonly date: string;
  readonly startMinute: number;
  readonly minutes: number;
  /** How many couriers (a planned shift is one; an open shift counts its takers). */
  readonly couriers: number;
}

/** Couriers on duty for any part of each slot of a day. */
export function bookedPerSlot(
  date: string,
  spans: readonly CoverSpan[],
  slotMinutes: number,
): number[] {
  const booked = new Array<number>(slotsPerDay(slotMinutes)).fill(0);
  for (const span of spans) {
    if (span.date !== date || span.couriers <= 0 || span.minutes <= 0) continue;
    const end = Math.min(MINUTES_PER_DAY, span.startMinute + span.minutes);
    for (let slot = 0; slot < booked.length; slot += 1) {
      const slotStart = slot * slotMinutes;
      if (span.startMinute < slotStart + slotMinutes && end > slotStart) {
        booked[slot] = (booked[slot] ?? 0) + span.couriers;
      }
    }
  }
  return booked;
}

export interface SlotPlan extends SlotForecast {
  readonly suggested: number;
  readonly booked: number;
  /** Suggested less booked, never below 0. */
  readonly gap: number;
}

export interface DayPlan {
  readonly date: string;
  readonly event: ForecastEvent | null;
  readonly slots: readonly SlotPlan[];
  /** Runs of slots short of couriers, each a suggested open shift. */
  readonly gaps: readonly GapBlock[];
}

/** A run of slots short of couriers, as an open shift to offer. */
export interface GapBlock {
  readonly date: string;
  readonly startMinute: number;
  /** The run's length, at least `openShifts.minMinutes` and within the day. */
  readonly minutes: number;
  /** The most couriers short in any slot of the run. */
  readonly wanted: number;
}

/** A day's forecast against the couriers booked, slot by slot, and its gap runs. */
/**
 * A day's slots against the couriers booked. `fromMinute` (today: the Market's clock now) keeps
 * the gaps to shifts that start from then on; a slot that has started still shows its gap.
 */
export function planDay(
  day: DayForecast,
  spans: readonly CoverSpan[],
  settings: ForecastSettings,
  fromMinute = 0,
): DayPlan {
  const booked = bookedPerSlot(day.date, spans, settings.slotMinutes);
  const slots = day.slots.map((slot, index) => {
    const suggested = suggestedCouriers(slot.expected, settings);
    const have = booked[index] ?? 0;
    return { ...slot, suggested, booked: have, gap: Math.max(0, suggested - have) };
  });
  const ahead = slots.map((slot) => (slot.startMinute < fromMinute ? { ...slot, gap: 0 } : slot));
  const gaps = gapBlocks(day.date, ahead, settings).filter((gap) => gap.startMinute >= fromMinute);
  return { date: day.date, event: day.event, slots, gaps };
}

/** The longest open shift, in minutes (as a planned shift: 12 hours). */
export const MAX_OPEN_SHIFT_MINUTES = 720;

/**
 * The gaps as open shifts: the shortfall is cut into layers (a slot short 3 couriers is in layers
 * 1, 2 and 3), each layer's runs of consecutive short slots become shifts of one courier, and
 * shifts with the same start and length are added up. So a long thin gap and a short peak on top
 * of it become a long shift and a short one, never a long shift sized for the peak. A run longer
 * than the longest shift is cut in turn; a short run is stretched to the shortest open shift,
 * within the day.
 */
export function gapBlocks(
  date: string,
  slots: readonly SlotPlan[],
  settings: ForecastSettings,
): GapBlock[] {
  const wanted = new Map<string, GapBlock>();
  const add = (startMinute: number, minutes: number) => {
    const key = `${startMinute}/${minutes}`;
    const block = wanted.get(key);
    wanted.set(key, { date, startMinute, minutes, wanted: (block?.wanted ?? 0) + 1 });
  };
  const deepest = slots.reduce((most, slot) => Math.max(most, slot.gap), 0);
  for (let level = 1; level <= deepest; level += 1) {
    let index = 0;
    while (index < slots.length) {
      if ((slots[index]?.gap ?? 0) < level) {
        index += 1;
        continue;
      }
      const start = index;
      while (index < slots.length && (slots[index]?.gap ?? 0) >= level) index += 1;
      const runStart = slots[start]?.startMinute ?? 0;
      const runEnd = runStart + (index - start) * settings.slotMinutes;
      for (let from = runStart; from < runEnd; from += MAX_OPEN_SHIFT_MINUTES) {
        const to = Math.min(runEnd, from + MAX_OPEN_SHIFT_MINUTES);
        const minutes = Math.min(
          MAX_OPEN_SHIFT_MINUTES,
          Math.max(to - from, settings.openShifts.minMinutes),
        );
        // Stretched past midnight: start earlier instead, so the block stays within the day.
        add(Math.max(0, Math.min(from, MINUTES_PER_DAY - minutes)), minutes);
      }
    }
  }
  return [...wanted.values()].sort(
    (a, b) => a.startMinute - b.startMinute || b.minutes - a.minutes,
  );
}

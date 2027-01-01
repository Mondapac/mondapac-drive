// The demand forecast page (handoff 100): the API's answer shapes and the small rules the page
// shows them by. Times are `HH:MM` of the Market's clock; dates `YYYY-MM-DD` in its zone.

export const FORECAST_KEYS = {
  view: 'forecasting.forecast.view',
  manage: 'forecasting.open-shift.manage',
} as const;

export type ForecastState = 'off' | 'shadow' | 'on';
export type ForecastMethod = 'seasonal' | 'baseline' | 'none';

export interface ForecastSlot {
  readonly start: string;
  readonly expected: number;
  readonly suggested: number;
  readonly booked: number;
  readonly gap: number;
}

export interface ForecastGap {
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly wanted: number;
}

export interface ForecastDay {
  readonly date: string;
  readonly event: { readonly label: string; readonly percent: number } | null;
  readonly slots: readonly ForecastSlot[];
  readonly gaps: readonly ForecastGap[];
}

export interface OpenShift {
  readonly id: string;
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly wanted: number;
  readonly taken: number;
  readonly status: 'open' | 'cancelled';
}

export interface Forecast {
  readonly state: ForecastState;
  readonly timeZone: string;
  readonly today: string;
  readonly slotMinutes: number;
  readonly horizonDays: number;
  readonly deliveriesPerCourierHour: number;
  readonly openShiftMinMinutes: number;
  readonly serviceAreaCodes: readonly string[];
  readonly serviceAreaCode: string | null;
  readonly areas: readonly {
    readonly serviceAreaCode: string;
    readonly method: ForecastMethod;
    readonly weeksOfData: number;
  }[];
  readonly days: readonly ForecastDay[];
  readonly openShifts: readonly OpenShift[];
}

export interface Accuracy {
  readonly slots: number;
  readonly slotsWithBookings: number;
  readonly expected: number;
  readonly actual: number;
  readonly mapePercent: number | null;
  readonly wapePercent: number | null;
  readonly biasPercent: number | null;
}

export interface ForecastAccuracy {
  readonly state: ForecastState;
  readonly from: string;
  readonly to: string;
  readonly serviceAreaCode: string | null;
  readonly total: Accuracy;
  readonly days: readonly ({ readonly date: string } & Accuracy)[];
}

const AREA = /^[A-Za-z0-9_-]{1,64}$/u;

/** `?area=` as the API takes it, or null for every area added up. */
export function areaOf(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value !== undefined && AREA.test(value) ? value : null;
}

const withArea = (path: string, area: string | null) =>
  area === null ? path : `${path}?area=${encodeURIComponent(area)}`;

export const forecastPath = (area: string | null) => withArea('forecasting/admin/forecast', area);
export const accuracyPath = (area: string | null) => withArea('forecasting/admin/accuracy', area);

/** Slots worth a row: from the first to the last slot that expects or has anything. */
export function busySlots(day: ForecastDay): readonly ForecastSlot[] {
  const busy = (slot: ForecastSlot) => slot.expected > 0 || slot.suggested > 0 || slot.booked > 0;
  const first = day.slots.findIndex(busy);
  if (first < 0) return [];
  let last = day.slots.length - 1;
  while (last > first && !busy(day.slots[last] as ForecastSlot)) last -= 1;
  return day.slots.slice(first, last + 1);
}

export interface DayTotals {
  readonly expected: number;
  readonly peakSuggested: number;
  readonly shortSlots: number;
  readonly missingCourierHours: number;
}

/** A day's figures: expected deliveries, the busiest slot's couriers and the hours missing. */
export function totalsOf(day: ForecastDay, slotMinutes: number): DayTotals {
  let expected = 0;
  let peakSuggested = 0;
  let shortSlots = 0;
  let missing = 0;
  for (const slot of day.slots) {
    expected += slot.expected;
    peakSuggested = Math.max(peakSuggested, slot.suggested);
    if (slot.gap > 0) {
      shortSlots += 1;
      missing += (slot.gap * slotMinutes) / 60;
    }
  }
  return {
    expected: Math.round(expected * 10) / 10,
    peakSuggested,
    shortSlots,
    missingCourierHours: Math.round(missing * 10) / 10,
  };
}

/** The clock `minutes` after `start` (`HH:MM`), for the end of a gap or a shift. */
export function endOf(start: string, minutes: number): string {
  const [h, m] = start.split(':').map(Number);
  const total = (h ?? 0) * 60 + (m ?? 0) + minutes;
  const hours = Math.floor(total / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours >= 24
    ? `${pad(hours - 24)}:${pad(total % 60)}+1`
    : `${pad(hours)}:${pad(total % 60)}`;
}

/** An open shift that already covers this gap (same day, area, start and length). */
export function coveredBy(
  gap: ForecastGap,
  area: string,
  shifts: readonly OpenShift[],
): OpenShift | undefined {
  return shifts.find(
    (shift) =>
      shift.status === 'open' &&
      shift.serviceAreaCode === area &&
      shift.date === gap.date &&
      shift.start === gap.start &&
      shift.minutes === gap.minutes,
  );
}

/** How the accuracy figure reads: under 25% good, under 50% fair, else poor. */
export function accuracyTone(
  mape: number | null,
): 'neutral' | 'success' | 'attention' | 'critical' {
  if (mape === null) return 'neutral';
  if (mape < 25) return 'success';
  if (mape < 50) return 'attention';
  return 'critical';
}

/** The relative shade (0..4) of a slot's expected deliveries against the day's busiest slot. */
export function shadeOf(value: number, peak: number): number {
  if (peak <= 0 || value <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / peak) * 4)));
}

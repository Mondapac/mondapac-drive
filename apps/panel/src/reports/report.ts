// The report's figures as the API sends them (GET reporting/admin/report, package 71; each page
// of the Reports group asks only for its own parts, package 108), and the pure rules the pages
// and the CSV file are drawn with. No React here, so the rules are
// tested without rendering. Money is minor units of the report's currency.

export const RANGES = ['today', '7d', '30d', 'custom'] as const;
export type Range = (typeof RANGES)[number];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AREA = /^[A-Za-z0-9_-]{1,64}$/;

/** What the page shows: a range, a custom period's local dates, one service area or all. */
export interface ReportFilter {
  readonly range: Range;
  readonly from: string | null;
  readonly to: string | null;
  readonly area: string | null;
}

const one = (raw: unknown): string | undefined =>
  typeof raw === 'string'
    ? raw
    : Array.isArray(raw) && typeof raw[0] === 'string'
      ? raw[0]
      : undefined;

/** The filter of a URL's query; anything unreadable falls back to the last 7 days, every area. */
export function parseReportFilter(query: Readonly<Record<string, unknown>>): ReportFilter {
  const rawRange = one(query.range);
  const from = one(query.from);
  const to = one(query.to);
  const area = one(query.area);
  const range: Range =
    rawRange !== undefined && (RANGES as readonly string[]).includes(rawRange)
      ? (rawRange as Range)
      : '7d';
  const custom = range === 'custom' && from !== undefined && to !== undefined;
  const dates = custom && DATE.test(from) && DATE.test(to);
  return {
    range: range === 'custom' && !dates ? '7d' : range,
    from: dates ? from : null,
    to: dates ? to : null,
    area: area !== undefined && AREA.test(area) ? area : null,
  };
}

/** The longest custom period the API answers, in days. */
export const MAX_CUSTOM_DAYS = 92;

/**
 * Why a custom period cannot be read, before asking the API: its start after its end, or longer
 * than {@link MAX_CUSTOM_DAYS} days. Null when it can (or when the range is not custom).
 */
export function periodProblem(filter: ReportFilter): 'order' | 'too-long' | null {
  if (filter.range !== 'custom' || filter.from === null || filter.to === null) return null;
  const from = Date.parse(`${filter.from}T00:00:00Z`);
  const to = Date.parse(`${filter.to}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || from > to) return 'order';
  return (to - from) / 86_400_000 + 1 > MAX_CUSTOM_DAYS ? 'too-long' : null;
}

/** The filter as a query string (`?range=...`), for the API and for links. */
export function filterQuery(filter: ReportFilter): string {
  const params = new URLSearchParams({ range: filter.range });
  if (filter.range === 'custom' && filter.from !== null && filter.to !== null) {
    params.set('from', filter.from);
    params.set('to', filter.to);
  }
  if (filter.area !== null) params.set('area', filter.area);
  return `?${params.toString()}`;
}

/** A link to a Reports page (its path, `/reports/<page>`) with part of the filter changed. */
export function reportHref(
  path: string,
  filter: ReportFilter,
  change: Partial<ReportFilter> = {},
): string {
  const next = { ...filter, ...change };
  if (next.range !== 'custom') return `${path}${filterQuery({ ...next, from: null, to: null })}`;
  return `${path}${filterQuery(next)}`;
}

/** The parts of the report a page may ask the API for; the KPI figures always come. */
export const REPORT_SECTIONS = [
  'series',
  'by-hour',
  'reasons',
  'areas',
  'sellers',
  'dispatch',
  'couriers',
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** `&sections=...` for the parts a page reads; empty when it reads the KPI figures only. */
export const sectionsPart = (sections: readonly ReportSection[]): string =>
  sections.length === 0 ? '&sections=' : `&sections=${sections.join(',')}`;

export interface Figures {
  readonly booked: number;
  readonly delivered: number;
  readonly onTimePercent: number | null;
  readonly toPickupMinutes: number | null;
  readonly toDropoffMinutes: number | null;
  readonly failed: number;
  readonly failedPercent: number | null;
  readonly cancelled: number;
  readonly coldBookings: number;
  readonly coldBreaches: number;
  /** Money figures are null for a caller without `reporting.money.view`. */
  readonly feesMinor: number | null;
  readonly feePerDeliveryMinor: number | null;
  readonly courierCostMinor: number | null;
  readonly courierCostPerDeliveryMinor: number | null;
  readonly courierCostPercent: number | null;
}

export interface GroupFigures {
  /** Area code or seller key (an API older than this panel sends none). */
  readonly key?: string;
  readonly name: string;
  readonly booked: number;
  readonly delivered: number;
  readonly onTimePercent: number | null;
  readonly failedPercent: number | null;
  readonly toPickupMinutes: number | null;
  readonly feesMinor: number | null;
}

export const FAILURE_REASONS = [
  'recipient-not-home',
  'wrong-address',
  'recipient-refused',
  'no-safe-place',
  'damaged',
  'other',
  'courier-reported',
] as const;
export const CANCEL_REASONS = ['merchant-cancelled', 'operator-cancelled', 'unknown'] as const;
export const DISPATCH_OUTCOMES = [
  'round-1',
  'round-2',
  'round-3-plus',
  'direct',
  'manual',
  'no-courier',
] as const;

export interface Report {
  readonly range: Range;
  readonly serviceAreaCode: string | null;
  readonly serviceAreaCodes: readonly string[];
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: { readonly onDemandMinutes: number; readonly onTimeTargetPercent: number };
  readonly period: {
    readonly from: string;
    readonly to: string;
    readonly previousFrom: string;
    readonly previousTo: string;
    readonly bucket: 'hour' | 'day';
    readonly firstDay: string;
    readonly lastDay: string;
  };
  readonly current: Figures;
  readonly previous: Figures;
  /** Present when the page asked for it (`sections`). */
  readonly series?: readonly {
    readonly start: string;
    readonly booked: number;
    readonly delivered: number;
    readonly onTimePercent: number | null;
    readonly previousBooked: number;
  }[];
  /** Present when the page asked for it (`sections`). */
  readonly byHour?: readonly number[];
  /** Present when the page asked for it (`sections`). */
  readonly reasons?: {
    readonly failed: readonly { readonly reason: string; readonly count: number }[];
    readonly cancelled: readonly { readonly reason: string; readonly count: number }[];
  };
  /** Present when the page asked for it (`sections`). */
  readonly areas?: readonly GroupFigures[];
  /** Present when the page asked for it (`sections`). */
  readonly sellers?: readonly GroupFigures[];
  /** Present when the page asked for it (`sections`). */
  readonly dispatch?: {
    readonly outcomes: readonly { readonly outcome: string; readonly count: number }[];
    readonly offersPerDelivery: number | null;
  };
  /** Present when the page asked for it (`sections`). */
  readonly couriers?: {
    readonly activeCouriers: number;
    readonly deliveriesPerCourier: number | null;
    readonly busyMinutesPerDelivery: number | null;
    readonly busyHours: number;
  };
  readonly generatedAt: string;
  /** Whether the money figures are in the answer (the caller holds `reporting.money.view`). */
  readonly money: boolean;
}

export type DailyLine = Figures & { readonly day: string; readonly serviceAreaCode: string };

export interface DailyLines {
  readonly timezone: string;
  readonly currency: string;
  readonly money: boolean;
  readonly period: Report['period'];
  readonly lines: readonly DailyLine[];
}

/** Which way a lower figure is better: minutes, failures, cancellations, breaches and cost. */
const LOWER_IS_BETTER: ReadonlySet<keyof Figures> = new Set([
  'toPickupMinutes',
  'toDropoffMinutes',
  'failed',
  'failedPercent',
  'cancelled',
  'coldBreaches',
  'courierCostPerDeliveryMinor',
  'courierCostPercent',
]);

const UNIT: Readonly<Partial<Record<keyof Figures, 'points' | 'minutes'>>> = {
  onTimePercent: 'points',
  failedPercent: 'points',
  courierCostPercent: 'points',
  toPickupMinutes: 'minutes',
  toDropoffMinutes: 'minutes',
};

export type Change =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'percent' | 'points' | 'minutes';
      readonly amount: number;
      readonly direction: 'up' | 'down' | 'flat';
      readonly sentiment: 'good' | 'bad' | 'neutral';
    };

/**
 * The change of one figure against the previous period: in percent of a count or an amount, in
 * points of a rate, in minutes of a time. None when either side is missing, or a count grew from
 * zero.
 */
export function changeOf(key: keyof Figures, current: Figures, previous: Figures): Change {
  const now = current[key];
  const before = previous[key];
  if (now === null || before === null) return { kind: 'none' };
  const unit = UNIT[key] ?? 'percent';
  let amount: number;
  if (unit === 'percent') {
    if (before === 0) return { kind: 'none' };
    amount = Math.round(((now - before) / before) * 100);
  } else {
    amount = Math.round((now - before) * 10) / 10;
  }
  const direction = amount > 0 ? 'up' : amount < 0 ? 'down' : 'flat';
  const better = LOWER_IS_BETTER.has(key) ? direction === 'down' : direction === 'up';
  return {
    kind: unit,
    amount: Math.abs(amount),
    direction,
    sentiment: direction === 'flat' ? 'neutral' : better ? 'good' : 'bad',
  };
}

/** The columns of the CSV file: one line per local day and service area, figures only. */
export const CSV_COLUMNS = [
  'day',
  'service_area',
  'booked',
  'delivered',
  'on_time_percent',
  'median_minutes_to_pickup',
  'median_minutes_to_dropoff',
  'failed',
  'failed_percent',
  'cancelled',
  'cold_bookings',
  'cold_breaches',
  'fees_minor_units',
  'courier_pay_minor_units',
  'courier_pay_percent',
  'currency',
] as const;

/** The CSV columns left out for a caller without the money key. */
const MONEY_COLUMNS: ReadonlySet<string> = new Set([
  'fees_minor_units',
  'courier_pay_minor_units',
  'courier_pay_percent',
  'currency',
]);

/**
 * One cell: quoted, inner quotes doubled, and a leading = + - @ tab or return made text with a
 * quote mark so a spreadsheet never runs it as a formula (CSV injection).
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '""';
  let text = String(value);
  if (typeof value !== 'number' && /^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** The CSV text of the daily lines (CRLF lines, a header first). */
export function reportCsv(daily: DailyLines): string {
  const columns = daily.money ? CSV_COLUMNS : CSV_COLUMNS.filter((c) => !MONEY_COLUMNS.has(c));
  const lines = [columns.map((column) => csvCell(column)).join(',')];
  for (const line of daily.lines) {
    lines.push(
      [
        line.day,
        line.serviceAreaCode,
        line.booked,
        line.delivered,
        line.onTimePercent,
        line.toPickupMinutes,
        line.toDropoffMinutes,
        line.failed,
        line.failedPercent,
        line.cancelled,
        line.coldBookings,
        line.coldBreaches,
        ...(daily.money
          ? [line.feesMinor, line.courierCostMinor, line.courierCostPercent, daily.currency]
          : []),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The CSV file's name: the period's dates and the area. */
export function csvFileName(daily: DailyLines, area: string | null): string {
  const safeArea = area === null ? 'all-areas' : area.replace(/[^A-Za-z0-9_-]/g, '');
  return `report-${daily.period.firstDay}-to-${daily.period.lastDay}-${safeArea}.csv`;
}

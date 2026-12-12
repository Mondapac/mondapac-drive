// The dashboard's figures as the API sends them (GET delivery/admin/overview, package 72), and
// the pure rules the page draws them with: the change against the previous period and the range
// links. No React here, so the rules are tested without rendering.

export const RANGES = ['today', '7d', '30d'] as const;
export type Range = (typeof RANGES)[number];

export function rangeOf(raw: unknown): Range {
  return typeof raw === 'string' && (RANGES as readonly string[]).includes(raw)
    ? (raw as Range)
    : 'today';
}

export interface Figures {
  readonly booked: number;
  readonly delivered: number;
  readonly onTimePercent: number | null;
  readonly toPickupMinutes: number | null;
  readonly toDropoffMinutes: number | null;
  readonly failedPercent: number | null;
  readonly cancelled: number;
  readonly coldBreaches: number;
  readonly feesMinor: number;
}

export interface GroupRow {
  readonly name: string;
  readonly deliveries: number;
  readonly onTimePercent: number | null;
}

export interface Overview {
  readonly range: Range;
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: { readonly onDemandMinutes: number; readonly onTimeTargetPercent: number };
  readonly period: {
    readonly from: string;
    readonly to: string;
    readonly previousFrom: string;
    readonly previousTo: string;
    readonly bucket: 'hour' | 'day';
  };
  readonly current: Figures;
  readonly previous: Figures;
  readonly bookings: {
    readonly starts: readonly string[];
    readonly current: readonly (number | null)[];
    readonly previous: readonly number[];
  };
  readonly onTime: readonly {
    readonly start: string;
    readonly percent: number | null;
    readonly delivered: number;
  }[];
  readonly live: {
    readonly byStatus: Readonly<Record<string, number>>;
    readonly attention: number;
    readonly couriersOnDelivery: number;
  };
  readonly sellers: readonly GroupRow[];
  readonly areas: readonly GroupRow[];
  readonly suburbs: readonly GroupRow[];
  readonly generatedAt: string;
}

/** Which way a lower figure is better: minutes, failures, cancellations and breaches. */
export const LOWER_IS_BETTER: ReadonlySet<keyof Figures> = new Set([
  'toPickupMinutes',
  'toDropoffMinutes',
  'failedPercent',
  'cancelled',
  'coldBreaches',
]);

/** How a figure changed: in percent of the old value, in points (rates) or in minutes. */
export type Change =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'percent' | 'points' | 'minutes';
      readonly amount: number;
      readonly direction: 'up' | 'down' | 'flat';
      readonly sentiment: 'good' | 'bad' | 'neutral';
    };

const UNIT: Readonly<Record<keyof Figures, 'percent' | 'points' | 'minutes'>> = {
  booked: 'percent',
  delivered: 'percent',
  onTimePercent: 'points',
  toPickupMinutes: 'minutes',
  toDropoffMinutes: 'minutes',
  failedPercent: 'points',
  cancelled: 'percent',
  coldBreaches: 'percent',
  feesMinor: 'percent',
};

/**
 * The change of one figure against the previous period. None when either side is missing, or
 * when a count grew from zero (a percentage of nothing says nothing).
 */
export function changeOf(key: keyof Figures, current: Figures, previous: Figures): Change {
  const now = current[key];
  const before = previous[key];
  if (now === null || before === null) return { kind: 'none' };
  const unit = UNIT[key];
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

/** The live statuses in the order a delivery passes them, for the "Live now" chart. */
export const LIVE_STATUSES = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERY_FAILED',
  'RETURNING',
] as const;

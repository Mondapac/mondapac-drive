// The seller scorecard of package 101 (`GET delivery/admin/seller-scorecards`): per seller, prep
// time against the promise, courier wait at the pickup, orders not ready, cold-chain breaches
// at the pickup and waiting charges of the seller's fault.

export type TargetState = 'meets' | 'misses' | 'no-data';
export type ReadyGating = 'off' | 'shadow' | 'on';

export interface SellerScore {
  readonly sellerKey: string;
  readonly name: string;
  readonly deliveries: number;
  readonly pickups: number;
  readonly readySignals: number;
  readonly prepMeasured: number;
  readonly prepOnTime: number;
  readonly prepOnTimePercent: number | null;
  readonly avgPrepMinutes: number | null;
  readonly avgPromisedMinutes: number | null;
  readonly avgWaitSeconds: number | null;
  readonly notReady: number;
  readonly notReadyPercent: number | null;
  readonly waitBeforeReadySeconds: number;
  readonly coldBreachesAtPickup: number;
  readonly sellerFaultChargeMinor: number;
  readonly pickupChargeMinor: number;
  readonly currency: string;
  readonly pickupRating: number | null;
  readonly targets: {
    readonly prepOnTime: TargetState;
    readonly notReady: TargetState;
    readonly wait: TargetState;
  };
}

export interface Scorecard {
  readonly period: {
    readonly from: string;
    readonly to: string;
    readonly firstDay: string;
    readonly lastDay: string;
  };
  readonly truncated: boolean;
  readonly sla: {
    readonly readyGating: ReadyGating;
    readonly offerLeadMinutes: number;
    readonly prepGraceMinutes: number;
    readonly prepOnTimeTargetPercent: number;
    readonly notReadyMaxPercent: number;
    readonly waitTargetMinutes: number;
  };
  readonly latePickupMinutes: number;
  readonly scores: readonly SellerScore[];
}

/** The scorecard periods the page offers: this week, last week, or the last 30 or 90 days. */
export const SCORE_PERIODS = ['week', 'last-week', '30', '90'] as const;
export type ScorePeriod = (typeof SCORE_PERIODS)[number];

export interface ScorecardQuery {
  readonly period: ScorePeriod;
  /** One seller's key, or null for every seller. */
  readonly seller: string | null;
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** The page's URL parameters, checked: another shape falls back to the default. */
export function parseScorecardQuery(
  raw: Record<string, string | string[] | undefined>,
): ScorecardQuery {
  const period = one(raw['period']);
  const seller = one(raw['seller'])?.trim().toLowerCase().slice(0, 120) ?? '';
  return {
    period: SCORE_PERIODS.find((entry) => entry === period) ?? 'week',
    // eslint-disable-next-line no-control-regex
    seller: seller === '' || /[\u0000-\u001f\u007f]/.test(seller) ? null : seller,
  };
}

/** The panel's own URL of a query; defaults are left out. */
export function scorecardHref(query: ScorecardQuery, file = ''): string {
  const params = new URLSearchParams();
  if (query.period !== 'week') params.set('period', query.period);
  if (query.seller !== null) params.set('seller', query.seller);
  const text = params.toString();
  const base = `/seller-scorecard${file}`;
  return text === '' ? base : `${base}?${text}`;
}

/** The API read of a query. */
export function scorecardApiPath(query: ScorecardQuery): string {
  const params = new URLSearchParams();
  if (query.period === 'last-week') params.set('weeksAgo', '1');
  else if (query.period !== 'week') params.set('days', query.period);
  if (query.seller !== null) params.set('seller', query.seller);
  const text = params.toString();
  return text === ''
    ? 'delivery/admin/seller-scorecards'
    : `delivery/admin/seller-scorecards?${text}`;
}

/** Seconds as whole minutes, half up; null stays null. */
export function minutesOf(seconds: number | null): number | null {
  return seconds === null ? null : Math.round(seconds / 60);
}

const CSV_COLUMNS = [
  'seller',
  'deliveries',
  'pickups',
  'ready_signals',
  'prep_on_time_percent',
  'avg_prep_minutes',
  'avg_promised_minutes',
  'avg_wait_minutes',
  'not_ready',
  'not_ready_percent',
  'wait_before_ready_minutes',
  'cold_breaches_at_pickup',
  'seller_fault_waiting_charge_minor',
  'pickup_waiting_charge_minor',
  'currency',
  'pickup_rating',
] as const;

/** A CSV cell: quoted when needed; a leading formula sign is neutralised. */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/u.test(text)) text = `'${text}`;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The scorecard as CSV, the same columns as the API's own export (CRLF line ends). */
export function scorecardCsv(scores: readonly SellerScore[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const score of scores) {
    lines.push(
      [
        score.name,
        score.deliveries,
        score.pickups,
        score.readySignals,
        score.prepOnTimePercent,
        score.avgPrepMinutes,
        score.avgPromisedMinutes,
        minutesOf(score.avgWaitSeconds),
        score.notReady,
        score.notReadyPercent,
        minutesOf(score.waitBeforeReadySeconds),
        score.coldBreachesAtPickup,
        score.sellerFaultChargeMinor,
        score.pickupChargeMinor,
        score.currency,
        score.pickupRating,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function scorecardFileName(card: Scorecard): string {
  return `seller-scorecard-${card.period.firstDay}-${card.period.lastDay}.csv`;
}

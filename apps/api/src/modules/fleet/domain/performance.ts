import type { Temporal } from '@mondapac-drive/shared-kernel';

/** The raw counts and means the reads answer for one courier over a window. */
export interface PerformanceCounts {
  readonly offers: {
    readonly sent: number;
    readonly accepted: number;
    readonly declined: number;
    readonly expired: number;
  };
  readonly delivered: number;
  readonly failed: number;
  readonly withPromise: number;
  readonly onTime: number;
  /** Mean seconds from assignment to pickup, null when no pickup. */
  readonly avgPickupSeconds: number | null;
  /** Mean seconds from pickup to delivery, null when no delivery. */
  readonly avgDropSeconds: number | null;
}

export const PERFORMANCE_WINDOWS = [7, 30] as const;
export type PerformanceDays = (typeof PERFORMANCE_WINDOWS)[number];

export interface CourierPerformance extends PerformanceCounts {
  readonly days: PerformanceDays;
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  /** accepted / (accepted + declined + expired), 0..1; null with nothing to divide. */
  readonly acceptanceRate: number | null;
  /** onTime / withPromise, 0..1. */
  readonly onTimeRate: number | null;
}

/** A ratio rounded to four decimals, or null when `whole` is zero. */
export function rate(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 10_000) / 10_000;
}

/** A mean in whole seconds, or null when there was nothing to average. */
export function wholeSeconds(mean: number | null): number | null {
  return mean === null || !Number.isFinite(mean) ? null : Math.round(mean);
}

/** The window of `days` ending at `to`: [to - days, to). */
export function performanceWindow(days: PerformanceDays, to: Temporal.Instant) {
  return { days, from: to.subtract({ hours: days * 24 }), to };
}

/** The figures of a window from its counts. Withdrawn offers are not counted at all. */
export function performanceOf(
  days: PerformanceDays,
  from: Temporal.Instant,
  to: Temporal.Instant,
  counts: PerformanceCounts,
): CourierPerformance {
  const { accepted, declined, expired } = counts.offers;
  return {
    ...counts,
    days,
    from,
    to,
    acceptanceRate: rate(accepted, accepted + declined + expired),
    onTimeRate: rate(counts.onTime, counts.withPromise),
    avgPickupSeconds: wholeSeconds(counts.avgPickupSeconds),
    avgDropSeconds: wholeSeconds(counts.avgDropSeconds),
  };
}

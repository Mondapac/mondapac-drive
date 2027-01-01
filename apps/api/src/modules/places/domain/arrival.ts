import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import type { StopKind } from './place';

/** What the geofence saw at one stop for one courier, and when the courier reported by hand. */
export interface Arrival {
  readonly deliveryId: Id<'Delivery'>;
  readonly stop: StopKind;
  readonly courierId: string;
  /** The mode at detection; null for a manual arrival the geofence did not see. */
  readonly mode: 'shadow' | 'on' | null;
  readonly detectedAt: Temporal.Instant | null;
  readonly manualAt: Temporal.Instant | null;
  /** Whether the detection was recorded on the delivery. */
  readonly applied: boolean;
  readonly undoneAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
}

export type SweepStep = 'nothing' | 'detect';

/**
 * Whether the geofence still has something to see at a stop. A detection fires once: never
 * again after it was recorded on the delivery or undone, and a manual arrival always wins (with
 * one only measured, so the panel can compare).
 */
export function sweepStep(
  row: Arrival | undefined,
  mode: 'shadow' | 'on',
  arrived: boolean,
): SweepStep {
  if (row?.undoneAt || row?.applied) return 'nothing';
  // Already at the stop: only a manual arrival the geofence has not seen is still measured.
  if (arrived) return row?.manualAt && row.detectedAt === null ? 'detect' : 'nothing';
  if (row?.manualAt) return 'nothing';
  if (row?.detectedAt && mode === 'shadow') return 'nothing';
  return 'detect';
}

/** When an automatic arrival can no longer be undone, or null when it cannot now. */
export function undoUntil(
  arrivedAt: Temporal.Instant,
  undoSeconds: number,
  now: Temporal.Instant,
): Temporal.Instant | null {
  const until = arrivedAt.add({ seconds: undoSeconds });
  return now.epochMilliseconds < until.epochMilliseconds ? until : null;
}

export interface GeofenceFigures {
  readonly detected: number;
  readonly withManual: number;
  /** Seconds between detection and the manual report, either way round. */
  readonly medianGapSeconds: number | null;
  readonly p90GapSeconds: number | null;
  readonly autoApplied: number;
  readonly undone: number;
}

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: readonly number[], share: number): number | null =>
  sorted.length === 0 ? null : sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)]!;

export function geofenceFigures(arrivals: readonly Arrival[]): GeofenceFigures {
  const detected = arrivals.filter((row) => row.detectedAt !== null);
  const gaps = detected
    .flatMap((row) =>
      row.manualAt === null
        ? []
        : [
            Math.round(
              Math.abs(row.manualAt.epochMilliseconds - row.detectedAt!.epochMilliseconds) / 1000,
            ),
          ],
    )
    .sort((a, b) => a - b);
  return {
    detected: detected.length,
    withManual: gaps.length,
    medianGapSeconds: percentile(gaps, 0.5),
    p90GapSeconds: percentile(gaps, 0.9),
    autoApplied: detected.filter((row) => row.applied).length,
    undone: detected.filter((row) => row.undoneAt !== null).length,
  };
}

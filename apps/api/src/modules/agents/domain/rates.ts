import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

/** One entry of an agent's rate history: from `effectiveFrom` until the next entry. */
export interface RateChange {
  readonly id: Id<'AgentRate'>;
  readonly agentId: Id<'Agent'>;
  /** Basis points of net sales: 100 = 1 %. */
  readonly rateBps: number;
  readonly effectiveFrom: Temporal.Instant;
  readonly setAt: Temporal.Instant;
  /** The admin who set it; null for the rate given at join. */
  readonly setByAccountId: string | null;
}

/** Basis points in a whole: 10 000 = 100 %. */
export const BPS = 10_000;

/** Refuses a rate outside 0 to `maxRateBps` (the Market's ceiling), or not an integer. */
export function checkRate(rateBps: unknown, maxRateBps: number): number {
  if (
    typeof rateBps !== 'number' ||
    !Number.isInteger(rateBps) ||
    rateBps < 0 ||
    rateBps > maxRateBps
  ) {
    throw new AgentsDomainError(
      'validation.failed',
      `rateBps must be a whole number from 0 to ${maxRateBps}`,
    );
  }
  return rateBps;
}

/**
 * The rate in force at `instant`: the entry with the latest `effectiveFrom` not after it; when
 * two start at the same instant, the one set last. Null before the first entry.
 */
export function rateAt(
  history: readonly RateChange[],
  instant: Temporal.Instant,
): RateChange | null {
  let found: RateChange | null = null;
  for (const change of history) {
    if (Temporal.Instant.compare(change.effectiveFrom, instant) > 0) continue;
    if (
      found === null ||
      Temporal.Instant.compare(change.effectiveFrom, found.effectiveFrom) > 0 ||
      (Temporal.Instant.compare(change.effectiveFrom, found.effectiveFrom) === 0 &&
        Temporal.Instant.compare(change.setAt, found.setAt) >= 0)
    ) {
      found = change;
    }
  }
  return found;
}

/** The first change that starts after `instant`, if any: what an agent sees as "next rate". */
export function nextRateAfter(
  history: readonly RateChange[],
  instant: Temporal.Instant,
): RateChange | null {
  const later = history
    .filter((change) => Temporal.Instant.compare(change.effectiveFrom, instant) > 0)
    .sort((a, b) => Temporal.Instant.compare(a.effectiveFrom, b.effectiveFrom));
  return later[0] ?? null;
}

/** Oldest first, by start and then by when it was set. */
export function sortedHistory(history: readonly RateChange[]): RateChange[] {
  return [...history].sort(
    (a, b) =>
      Temporal.Instant.compare(a.effectiveFrom, b.effectiveFrom) ||
      Temporal.Instant.compare(a.setAt, b.setAt),
  );
}

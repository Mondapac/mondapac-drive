import type { MarketContext, Temporal } from '@mondapac-drive/shared-kernel';

/**
 * The storage of the AI Gateway's usage and budget (lite copy of the marketplace's): the tables
 * `platform.ai_calls`, `ai_budget_counters` and `ai_budget_reservations`. Implemented by
 * `platform/persistence/ai-usage/` and bound only by `AiModule`; no module reaches it. Every
 * method runs in the caller's unit, for that unit's Market.
 */
export interface AiUsageStore {
  /**
   * Adds `amountMicroUsd` to `held` of every line, in the order given, each only while
   * `held + amount <= cap` (one conditional UPDATE per row). Missing rows are created first.
   * Answers false at the first full line; the caller then ends its unit with `err`, so nothing of
   * it is kept. Read-write unit.
   */
  hold(
    market: MarketContext,
    lines: readonly BudgetLine[],
    amountMicroUsd: number,
  ): Promise<boolean>;

  /** Corrects `held` by `heldDelta` and adds `spent` on each counter, with no cap condition. */
  adjust(
    market: MarketContext,
    keys: readonly BudgetCounterKey[],
    heldDelta: number,
    spent: number,
  ): Promise<void>;

  /** `held` and `spent` of each counter that exists, by {@link counterKeyText}. */
  countersOf(
    market: MarketContext,
    keys: readonly BudgetCounterKey[],
  ): Promise<ReadonlyMap<string, CounterAmounts>>;

  addReservation(market: MarketContext, reservation: ReservationRecord): Promise<void>;

  /**
   * Deletes the reservation and answers it, or null when it is gone (settled or swept already):
   * of two concurrent takes exactly one gets the row, so a settle counts once.
   */
  takeReservation(market: MarketContext, id: string): Promise<ReservationRecord | null>;

  /** Up to `limit` ids of reservations that expired before `before`, soonest first. */
  expiredReservations(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly string[]>;

  /** Inserts the call's row; false when a row with the same id is there already. */
  addCall(market: MarketContext, call: CallRecord): Promise<boolean>;

  /** Deletes up to `limit` calls that occurred before `before`; answers how many. */
  purgeCalls(market: MarketContext, before: Temporal.Instant, limit: number): Promise<number>;

  /** Deletes up to `limit` counters whose period started before `before`; answers how many. */
  purgeCounters(market: MarketContext, before: Temporal.PlainDate, limit: number): Promise<number>;
}

export const AI_USAGE_STORE = Symbol('AI_USAGE_STORE');

export type BudgetPeriod = 'day' | 'month';
export type BudgetScopeKind = 'market' | 'capability';

/** One budget counter: a Market's period (its day or month) and a cap scope. */
export interface BudgetCounterKey {
  readonly period: BudgetPeriod;
  /** The day, or the first day of the month. */
  readonly periodStart: Temporal.PlainDate;
  readonly scope: BudgetScopeKind;
  /** The capability id; '' for the Market. */
  readonly scopeKey: string;
}

/** A counter a reservation holds on, with its cap. */
export interface BudgetLine extends BudgetCounterKey {
  readonly capMicroUsd: number;
}

export interface CounterAmounts {
  /** Reserved and not settled, plus settled spend. */
  readonly heldMicroUsd: number;
  readonly spentMicroUsd: number;
}

/** The text that names a counter in {@link AiUsageStore.countersOf}'s answer. */
export const counterKeyText = (key: BudgetCounterKey): string =>
  `${key.period}|${key.periodStart.toString()}|${key.scope}|${key.scopeKey}`;

export interface ReservationRecord {
  /** The call id. */
  readonly id: string;
  /** The Market day the counters were held on; the settle goes to it. */
  readonly day: Temporal.PlainDate;
  readonly capability: string;
  readonly estimateMicroUsd: number;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

/** How one attempt ended. */
export const CALL_OUTCOMES = ['ok', 'timeout', 'unavailable', 'rate-limited', 'rejected'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** One `platform.ai_calls` row: no text, person, IP or record id. */
export interface CallRecord {
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly day: Temporal.PlainDate;
  readonly capability: string;
  readonly provider: string;
  readonly model: string;
  readonly attempt: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicroUsd: number;
  readonly latencyMs: number;
  readonly outcome: CallOutcome;
}

import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac-drive/shared-kernel';
import type { Clock, IdGenerator, MarketContext } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../market-config/market-registry';
import type { UnitOfWork } from '../../unit-of-work/unit-of-work';
import type { AiCaps } from '../gateway-controls';
import {
  counterKeyText,
  type AiUsageStore,
  type BudgetCounterKey,
  type BudgetLine,
  type CallOutcome,
  type ReservationRecord,
} from './ai-usage-store';

/** A held reservation, settled once with {@link AiUsage.settle}. */
export interface Reservation {
  readonly id: string;
  readonly day: Temporal.PlainDate;
  readonly capability: string;
  readonly estimateMicroUsd: number;
}

/** What a sent call cost and how it went, for its usage row. */
export interface SettledCall {
  readonly occurredAt: Temporal.Instant;
  readonly provider: string;
  readonly model: string;
  readonly attempt: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicroUsd: number;
  readonly latencyMs: number;
  readonly outcome: CallOutcome;
}

/** What a capability or the Market has spent (held included) today and this month. */
export interface SpendSummary {
  readonly marketDayMicroUsd: number;
  readonly marketMonthMicroUsd: number;
  readonly capabilityDayMicroUsd: Readonly<Record<string, number>>;
}

/** Calls are kept 90 days; in hours, as an Instant has no calendar. */
export const AI_CALLS_KEPT = Temporal.Duration.from({ hours: 90 * 24 });
/** Counters are kept 25 months. */
export const AI_COUNTERS_KEPT = Temporal.Duration.from({ months: 25 });
/** A reservation outlives its call's timeout by this before the sweeper may release it. */
export const RESERVATION_GRACE = Temporal.Duration.from({ seconds: 60 });
/** Rows per unit and units per run, so a job run stays bounded. */
export const USAGE_BATCH = 500;
export const USAGE_MAX_BATCHES = 40;
/** How long a reserve or settle unit waits for a counter row's lock: fail closed quickly. */
export const USAGE_LOCK_TIMEOUT_MS = 1000;
/** Settle attempts before the failure is logged and the sweeper counts the estimate. */
export const SETTLE_ATTEMPTS = 3;

const logger = new Logger('AiUsage');

/**
 * The AI Gateway's budget and usage record (lite copy of the marketplace's). Before a call the
 * gateway reserves the most the call can cost on every counter of the call (the capability's day,
 * the Market's day and month), in one short read-write unit of its own (the gateway is never
 * called inside a unit); after it, one unit settles the reservation once with the real cost and
 * writes the call's row. A settle that never comes is counted in full by the sweeper, so a failure
 * over-counts and never under-counts.
 */
export class AiUsage {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AiUsageStore,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly markets: MarketRegistry,
  ) {}

  /** The Market day (in the Market's time zone) of an instant. */
  dayOf(market: MarketContext, at: Temporal.Instant): Temporal.PlainDate {
    return at.toZonedDateTimeISO(this.markets.get(market.marketId).timezone).toPlainDate();
  }

  /**
   * The counters of a call on a day, in the one fixed order every unit takes them: the
   * capability's day, the Market's day, then the Market's month (the rows every call shares are
   * locked last, so they are held the shortest time).
   */
  linesOf(capability: string, day: Temporal.PlainDate, caps: AiCaps): BudgetLine[] {
    const own = Object.hasOwn(caps.capabilityDay, capability) ? caps.capabilityDay[capability]! : 0;
    return [
      {
        period: 'day',
        periodStart: day,
        scope: 'capability',
        scopeKey: capability,
        capMicroUsd: own,
      },
      {
        period: 'day',
        periodStart: day,
        scope: 'market',
        scopeKey: '',
        capMicroUsd: caps.marketDay,
      },
      {
        period: 'month',
        periodStart: day.with({ day: 1 }),
        scope: 'market',
        scopeKey: '',
        capMicroUsd: caps.marketMonth,
      },
    ];
  }

  /**
   * Whether a cap of the call is full now: it cannot take `roomMicroUsd` more (at least 1, so a
   * cap of 0 is always full). Always opens its read-only unit, so a caller inside an open unit is
   * refused. Throws on a store failure; the gateway treats that as off.
   */
  async overBudget(
    market: MarketContext,
    capability: string,
    caps: AiCaps,
    roomMicroUsd: number,
  ): Promise<boolean> {
    const lines = this.linesOf(capability, this.dayOf(market, this.clock.now()), caps);
    const room = Math.max(1, roomMicroUsd);
    // A cap that cannot take the room even when empty is full without a read.
    if (lines.some((line) => line.capMicroUsd < room)) {
      await this.#read(market, []);
      return true;
    }
    const counters = await this.#read(market, lines);
    return lines.some(
      (line) => line.capMicroUsd - (counters.get(counterKeyText(line))?.heldMicroUsd ?? 0) < room,
    );
  }

  /** What the Market and each named capability hold today and this month (the settings page). */
  async spend(market: MarketContext, capabilities: readonly string[]): Promise<SpendSummary> {
    const day = this.dayOf(market, this.clock.now());
    const marketDay: BudgetCounterKey = {
      period: 'day',
      periodStart: day,
      scope: 'market',
      scopeKey: '',
    };
    const marketMonth: BudgetCounterKey = {
      period: 'month',
      periodStart: day.with({ day: 1 }),
      scope: 'market',
      scopeKey: '',
    };
    const own = capabilities.map((capability): BudgetCounterKey => ({
      period: 'day',
      periodStart: day,
      scope: 'capability',
      scopeKey: capability,
    }));
    const counters = await this.#read(market, [marketDay, marketMonth, ...own]);
    const held = (key: BudgetCounterKey) => counters.get(counterKeyText(key))?.heldMicroUsd ?? 0;
    return {
      marketDayMicroUsd: held(marketDay),
      marketMonthMicroUsd: held(marketMonth),
      capabilityDayMicroUsd: Object.fromEntries(own.map((key) => [key.scopeKey, held(key)])),
    };
  }

  async #read(market: MarketContext, keys: readonly BudgetCounterKey[]) {
    const read = await this.unitOfWork.run(
      market,
      async () => ok(await this.store.countersOf(market, keys)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('AI budget not read');
    return read.value;
  }

  /**
   * Holds `estimateMicroUsd` on every counter of the call, all or nothing, and records the
   * reservation with its expiry (`ttl` after now). Answers 'over-budget' when a cap is full.
   * Throws on a store failure; the gateway then calls nothing.
   */
  async reserve(
    market: MarketContext,
    capability: string,
    caps: AiCaps,
    estimateMicroUsd: number,
    ttl: Temporal.Duration,
  ): Promise<Reservation | 'over-budget'> {
    const now = this.clock.now();
    const day = this.dayOf(market, now);
    const id = this.ids.next<'AiCall'>();
    const lines = this.linesOf(capability, day, caps);
    const held = await this.unitOfWork.run<Reservation, 'over-budget'>(
      market,
      async () => {
        await this.store.addReservation(market, {
          id,
          day,
          capability,
          estimateMicroUsd,
          createdAt: now,
          expiresAt: now.add(ttl),
        });
        if (!(await this.store.hold(market, lines, estimateMicroUsd))) return err('over-budget');
        return ok({ id, day, capability, estimateMicroUsd });
      },
      { lockTimeoutMs: USAGE_LOCK_TIMEOUT_MS },
    );
    return held.ok ? held.value : held.error;
  }

  /**
   * Settles a reservation once: it is deleted and each counter's `held` is corrected to the real
   * cost, which is added to `spent`. `call` null means nothing was sent: the estimate is released.
   * When the sweeper took the reservation already it counted the whole estimate, so only the
   * call's row is written. Tried {@link SETTLE_ATTEMPTS} times; never throws.
   */
  async settle(
    market: MarketContext,
    reservation: Reservation,
    call: SettledCall | null,
  ): Promise<void> {
    for (let attempt = 1; attempt <= SETTLE_ATTEMPTS; attempt += 1) {
      try {
        await this.#settleOnce(market, reservation, call);
        return;
      } catch {
        // Retried: a lock wait on a hot row is usually gone a moment later.
      }
    }
    logger.error({
      msg: 'ai.usage.settle-failed',
      marketId: market.marketId,
      capability: reservation.capability,
    });
  }

  async #settleOnce(
    market: MarketContext,
    reservation: Reservation,
    call: SettledCall | null,
  ): Promise<void> {
    const cost = call?.costMicroUsd ?? 0;
    const settled = await this.unitOfWork.run(
      market,
      async () => {
        const taken = await this.store.takeReservation(market, reservation.id);
        if (call !== null) {
          const first = await this.store.addCall(market, {
            id: reservation.id,
            day: reservation.day,
            capability: reservation.capability,
            ...call,
          });
          if (!first) return ok(null);
        }
        if (taken === null) return ok(null);
        await this.store.adjust(market, this.#keysOf(taken), cost - taken.estimateMicroUsd, cost);
        return ok(null);
      },
      { lockTimeoutMs: USAGE_LOCK_TIMEOUT_MS },
    );
    if (!settled.ok) throw new Error('not settled');
  }

  #keysOf(reservation: Pick<ReservationRecord, 'capability' | 'day'>): BudgetCounterKey[] {
    // `adjust` checks no cap: the caps here only give the keys.
    return this.linesOf(reservation.capability, reservation.day, {
      marketDay: 0,
      marketMonth: 0,
      capabilityDay: {},
    }).map(({ period, periodStart, scope, scopeKey }) => ({
      period,
      periodStart,
      scope,
      scopeKey,
    }));
  }

  /**
   * Ends reservations a server never settled: each expired one is taken and its whole estimate
   * counted as spent, one unit each. Stops after `runForMs`.
   */
  async sweep(
    market: MarketContext,
    runForMs?: number,
  ): Promise<{ released: number; backlog: boolean }> {
    let released = 0;
    const deadline = this.#deadlineOf(runForMs);
    const late = () =>
      deadline !== undefined && Temporal.Instant.compare(this.clock.now(), deadline) >= 0;
    for (let batch = 0; batch < USAGE_MAX_BATCHES; batch += 1) {
      if (late()) return { released, backlog: true };
      const ids = await this.unitOfWork.run(
        market,
        async () => ok(await this.store.expiredReservations(market, this.clock.now(), USAGE_BATCH)),
        { readOnly: true },
      );
      if (!ids.ok) return { released, backlog: false };
      for (const id of ids.value) {
        if (late()) return { released, backlog: true };
        const done = await this.unitOfWork.run(
          market,
          async () => {
            const taken = await this.store.takeReservation(market, id);
            if (taken === null) return ok(false);
            await this.store.adjust(market, this.#keysOf(taken), 0, taken.estimateMicroUsd);
            return ok(true);
          },
          { lockTimeoutMs: USAGE_LOCK_TIMEOUT_MS },
        );
        if (done.ok && done.value) released += 1;
      }
      if (ids.value.length < USAGE_BATCH) return { released, backlog: false };
    }
    return { released, backlog: true };
  }

  /** Calls older than 90 days and counters older than 25 months, in batches. */
  async purge(
    market: MarketContext,
    runForMs?: number,
  ): Promise<{ calls: number; counters: number; backlog: boolean }> {
    const now = this.clock.now();
    const deadline = this.#deadlineOf(runForMs);
    const callsBefore = now.subtract(AI_CALLS_KEPT);
    const countersBefore = this.dayOf(market, now).subtract(AI_COUNTERS_KEPT);
    const calls = await this.#batches(market, deadline, () =>
      this.store.purgeCalls(market, callsBefore, USAGE_BATCH),
    );
    const counters = await this.#batches(market, deadline, () =>
      this.store.purgeCounters(market, countersBefore, USAGE_BATCH),
    );
    return {
      calls: calls.total,
      counters: counters.total,
      backlog: calls.backlog || counters.backlog,
    };
  }

  async #batches(
    market: MarketContext,
    deadline: Temporal.Instant | undefined,
    batch: () => Promise<number>,
  ): Promise<{ total: number; backlog: boolean }> {
    let total = 0;
    for (let index = 0; index < USAGE_MAX_BATCHES; index += 1) {
      if (deadline !== undefined && Temporal.Instant.compare(this.clock.now(), deadline) >= 0) {
        return { total, backlog: true };
      }
      const result = await this.unitOfWork.run(market, async () => ok(await batch()));
      if (!result.ok) return { total, backlog: false };
      total += result.value;
      if (result.value < USAGE_BATCH) return { total, backlog: false };
    }
    return { total, backlog: true };
  }

  #deadlineOf(runForMs: number | undefined): Temporal.Instant | undefined {
    return runForMs === undefined
      ? undefined
      : this.clock.now().add(Temporal.Duration.from({ milliseconds: runForMs }));
  }
}

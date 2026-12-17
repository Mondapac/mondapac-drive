import {
  err,
  ok,
  parseId,
  type CallContext,
  type MarketContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import type { AppConfig } from '../../src/platform/config/app-config';
import { ProviderSecret } from '../../src/platform/config/payment-provider';
import {
  ROUTE_PROVIDER,
  routeIdOf,
  type RouteKind,
  type RouteRow,
} from '../../src/platform/ai/catalogue/route-catalogue';
import type {
  ModelCredentials,
  ModelProvider,
  ModelRequest,
  ModelTurn,
} from '../../src/platform/ai/model-provider';
import { ModelProviderError } from '../../src/platform/ai/model-provider';
import {
  counterKeyText,
  type AiUsageStore,
  type BudgetCounterKey,
  type BudgetLine,
  type CallRecord,
  type CounterAmounts,
  type ReservationRecord,
} from '../../src/platform/ai/usage/ai-usage-store';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';

// Fakes of the AI gateway lite (handoff 84): no model and no database is reached.

/**
 * A checked route on each route kind in a test region (AU's Sydney and ZZ's synthetic one). An
 * anthropic-api or gemini-api row records no region; an openai-api row records `au` in AU (its
 * residency host) and none elsewhere.
 */
export function checkedRow(
  route: RouteKind,
  family: string,
  region: string,
  /** A Bedrock model id prefix: `au.anthropic.` gives a second row of the family a distinct id. */
  bedrockPrefix: 'anthropic.' | 'au.anthropic.' = 'anthropic.',
): RouteRow {
  const model = route === 'bedrock-mantle' ? `${bedrockPrefix}${family}` : family;
  const rowRegion =
    route === 'bedrock-mantle' ? region : route === 'openai-api' && region === 'au' ? 'au' : null;
  return {
    id: routeIdOf({ route, model, region: rowRegion }),
    provider: ROUTE_PROVIDER[route],
    route,
    family,
    model,
    region: rowRegion,
    location: rowRegion ?? 'Global',
    dataTerms: {
      noRetention: true,
      noTraining: true,
      checkedOn: '2026-12-16',
      reference: 'test',
      reviewer: 'test',
    },
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    retiresOn: null,
  };
}

/** A model provider that answers from a script and records what it was sent. */
export class FakeModelProvider implements ModelProvider {
  readonly calls: { credentials: ModelCredentials; request: ModelRequest }[] = [];
  /** Answers in order; a string is the answer's text (`hang` never answers), an Error is thrown. */
  readonly script: (string | Error)[] = [];

  async call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn> {
    this.calls.push({ credentials, request });
    const next = this.script.shift() ?? 'A short answer.';
    if (next === 'hang') {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    if (next instanceof Error) throw next;
    return { text: next, stop: 'end', usage: { inputTokens: 1000, outputTokens: 100 } };
  }
}

export const serverError = () => new ModelProviderError('server');

/** The usage store in memory; snapshots let the fake unit roll back an `err`. */
export class InMemoryAiUsageStore implements AiUsageStore {
  counters = new Map<string, CounterAmounts>();
  reservations = new Map<string, ReservationRecord>();
  calls = new Map<string, CallRecord>();

  snapshot() {
    return {
      counters: new Map(this.counters),
      reservations: new Map(this.reservations),
      calls: new Map(this.calls),
    };
  }

  restore(snapshot: ReturnType<InMemoryAiUsageStore['snapshot']>): void {
    this.counters = snapshot.counters;
    this.reservations = snapshot.reservations;
    this.calls = snapshot.calls;
  }

  hold(_market: MarketContext, lines: readonly BudgetLine[], amount: number) {
    for (const line of lines) {
      const key = counterKeyText(line);
      const now = this.counters.get(key) ?? { heldMicroUsd: 0, spentMicroUsd: 0 };
      if (now.heldMicroUsd + amount > line.capMicroUsd) return Promise.resolve(false);
      this.counters.set(key, { ...now, heldMicroUsd: now.heldMicroUsd + amount });
    }
    return Promise.resolve(true);
  }

  adjust(
    _market: MarketContext,
    keys: readonly BudgetCounterKey[],
    heldDelta: number,
    spent: number,
  ) {
    for (const key of keys) {
      const text = counterKeyText(key);
      const now = this.counters.get(text);
      if (now === undefined) continue;
      this.counters.set(text, {
        heldMicroUsd: now.heldMicroUsd + heldDelta,
        spentMicroUsd: now.spentMicroUsd + spent,
      });
    }
    return Promise.resolve();
  }

  countersOf(_market: MarketContext, keys: readonly BudgetCounterKey[]) {
    const found = new Map<string, CounterAmounts>();
    for (const key of keys) {
      const value = this.counters.get(counterKeyText(key));
      if (value !== undefined) found.set(counterKeyText(key), value);
    }
    return Promise.resolve(found);
  }

  addReservation(_market: MarketContext, reservation: ReservationRecord) {
    this.reservations.set(reservation.id, reservation);
    return Promise.resolve();
  }

  takeReservation(_market: MarketContext, id: string) {
    const found = this.reservations.get(id) ?? null;
    this.reservations.delete(id);
    return Promise.resolve(found);
  }

  expiredReservations(_market: MarketContext, before: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.reservations.values()]
        .filter((reservation) => reservation.expiresAt.epochMilliseconds < before.epochMilliseconds)
        .slice(0, limit)
        .map((reservation) => reservation.id),
    );
  }

  addCall(_market: MarketContext, call: CallRecord) {
    if (this.calls.has(call.id)) return Promise.resolve(false);
    this.calls.set(call.id, call);
    return Promise.resolve(true);
  }

  purgeCalls() {
    return Promise.resolve(0);
  }

  purgeCounters() {
    return Promise.resolve(0);
  }
}

/** A unit of work over the in-memory store: an `err` or a throw rolls the store back. */
export class FakeAiUnitOfWork implements UnitOfWork {
  /** Set to make every unit fail, as a database that cannot be reached. */
  down = false;
  constructor(private readonly store: InMemoryAiUsageStore) {}

  async run<T, E>(
    _market: MarketContext,
    work: () => Promise<Result<T, E>>,
  ): Promise<Result<T, E>> {
    if (this.down) throw new Error('database down');
    const before = this.store.snapshot();
    try {
      const result = await work();
      if (!result.ok) this.store.restore(before);
      return result;
    } catch (error) {
      this.store.restore(before);
      throw error;
    }
  }

  runOnce(): never {
    throw new Error('not used');
  }
}

/** An app configuration with the AI keys set (or not) and the kill switch. */
export function aiConfig(
  keys: { anthropic?: boolean; bedrock?: boolean; openai?: boolean; gemini?: boolean } = {
    anthropic: true,
    bedrock: true,
    openai: true,
    gemini: true,
  },
  killSwitch = false,
): AppConfig {
  return {
    aiModels: {
      killSwitch,
      anthropicApiKey: keys.anthropic ? new ProviderSecret('test-anthropic-key-0123456789') : null,
      bedrockApiKey: keys.bedrock ? new ProviderSecret('test-bedrock-key-0123456789') : null,
      openAiApiKey: keys.openai ? new ProviderSecret('test-openai-key-0123456789') : null,
      geminiApiKey: keys.gemini ? new ProviderSecret('test-gemini-key-0123456789') : null,
    },
  } as unknown as AppConfig;
}

const ADMIN_SESSION = '0190d000-0000-7000-8000-00000000b001';

/** A signed-in admin of the Market, and the Market's system actor. */
export function aiCallers(code: string): {
  market: MarketContext;
  admin: CallContext;
  system: CallContext;
  courier: CallContext;
} {
  const market = testMarketContext(code, 'default');
  const id = <K extends string>(text: string) => {
    const parsed = parseId<K>(text);
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value;
  };
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id('0190d000-0000-7000-8000-00000000a001'),
      sessionId: id(ADMIN_SESSION),
      merchantId: null,
    }),
  );
  const courier = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'courier',
      accountId: id('0190d000-0000-7000-8000-00000000a002'),
      sessionId: id('0190d000-0000-7000-8000-00000000b002'),
      merchantId: null,
    }),
  );
  return { market, admin, system: testCallContext(market, 'system'), courier };
}

export { err, ok };

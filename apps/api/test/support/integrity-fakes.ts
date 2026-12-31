import { ok, Temporal, type MarketContext, type MarketId } from '@mondapac-drive/shared-kernel';
import type {
  CaseListQuery,
  DeliveryDropoffs,
  DeliveryTrails,
  IntegrityKeys,
  IntegrityRepository,
  Observation,
  ObservationKind,
  PurgeCounts,
} from '../../src/modules/integrity/application/ports';
import type { IntegrityCase, Signal } from '../../src/modules/integrity/domain/case';
import type { LatLng, SignalKind, TrailPoint } from '../../src/modules/integrity/domain/signals';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { fakeRunOnce } from './fake-run-once';

const after = (at: Temporal.Instant, since: Temporal.Instant) =>
  Temporal.Instant.compare(at, since) >= 0;

/** An in-memory {@link IntegrityRepository} of one test, every Market apart. */
export class InMemoryIntegrityStore implements IntegrityRepository {
  readonly observations: (Observation & { readonly marketId: MarketId })[] = [];
  readonly signals: (Signal & { readonly marketId: MarketId })[] = [];
  readonly cases = new Map<string, IntegrityCase & { readonly marketId: MarketId }>();

  addObservation(market: MarketContext, observation: Observation): Promise<void> {
    this.observations.push({ ...observation, marketId: market.marketId });
    return Promise.resolve();
  }

  private observed(market: MarketContext, kind: ObservationKind, since: Temporal.Instant) {
    return this.observations.filter(
      (row) => row.marketId === market.marketId && row.kind === kind && after(row.at, since),
    );
  }

  countObservations(
    market: MarketContext,
    kind: ObservationKind,
    since: Temporal.Instant,
    filter: { readonly courierId?: string; readonly key?: string; readonly deliveryId?: string },
  ): Promise<number> {
    return Promise.resolve(
      this.observed(market, kind, since).filter(
        (row) =>
          (filter.courierId === undefined || row.courierId === filter.courierId) &&
          (filter.key === undefined || row.key === filter.key) &&
          (filter.deliveryId === undefined || row.deliveryId === filter.deliveryId),
      ).length,
    );
  }

  distinctCouriers(
    market: MarketContext,
    kind: ObservationKind,
    key: string,
    since: Temporal.Instant,
  ): Promise<number> {
    const rows = this.observed(market, kind, since).filter((row) => row.key === key);
    return Promise.resolve(new Set(rows.map((row) => row.courierId)).size);
  }

  distinctKeys(
    market: MarketContext,
    kind: ObservationKind,
    courierId: string,
    since: Temporal.Instant,
  ): Promise<number> {
    const rows = this.observed(market, kind, since).filter(
      (row) => row.courierId === courierId && row.key !== null,
    );
    return Promise.resolve(new Set(rows.map((row) => row.key)).size);
  }

  signalSince(
    market: MarketContext,
    courierId: string,
    kind: SignalKind,
    subject: string,
    since: Temporal.Instant,
  ): Promise<boolean> {
    return Promise.resolve(
      this.signals.some(
        (row) =>
          row.marketId === market.marketId &&
          row.courierId === courierId &&
          row.kind === kind &&
          row.subject === subject &&
          after(row.detectedAt, since),
      ),
    );
  }

  insertSignal(market: MarketContext, signal: Signal): Promise<void> {
    this.signals.push({ ...signal, marketId: market.marketId });
    return Promise.resolve();
  }

  findOpenCase(market: MarketContext, courierId: string): Promise<IntegrityCase | undefined> {
    return Promise.resolve(
      [...this.cases.values()].find(
        (row) =>
          row.marketId === market.marketId && row.courierId === courierId && row.status === 'open',
      ),
    );
  }

  findCase(market: MarketContext, caseId: string): Promise<IntegrityCase | undefined> {
    const found = this.cases.get(caseId);
    return Promise.resolve(found?.marketId === market.marketId ? found : undefined);
  }

  saveCase(
    market: MarketContext,
    found: IntegrityCase,
    expectedVersion: number | undefined,
  ): Promise<void> {
    const stored = this.cases.get(found.id);
    if (
      expectedVersion === undefined ? stored !== undefined : stored?.version !== expectedVersion
    ) {
      return Promise.reject(new StaleAggregateError('integrity.case', found.id));
    }
    this.cases.set(found.id, { ...found, marketId: market.marketId });
    return Promise.resolve();
  }

  listCases(market: MarketContext, query: CaseListQuery): Promise<IntegrityCase[]> {
    return Promise.resolve(
      [...this.cases.values()]
        .filter((row) => row.marketId === market.marketId && row.status === query.status)
        .sort((a, b) => b.score - a.score)
        .slice(0, query.limit),
    );
  }

  signalsOfCase(market: MarketContext, caseId: string, limit: number): Promise<Signal[]> {
    return Promise.resolve(
      this.signals
        .filter((row) => row.marketId === market.marketId && row.caseId === caseId)
        .slice(0, limit),
    );
  }

  shadowSignals(market: MarketContext, since: Temporal.Instant, limit: number): Promise<Signal[]> {
    return Promise.resolve(
      this.signals
        .filter(
          (row) =>
            row.marketId === market.marketId &&
            row.mode === 'shadow' &&
            after(row.detectedAt, since),
        )
        .slice(0, limit),
    );
  }

  signalCounts(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<
    { readonly kind: SignalKind; readonly mode: 'shadow' | 'on'; readonly count: number }[]
  > {
    const counts = new Map<string, { kind: SignalKind; mode: 'shadow' | 'on'; count: number }>();
    for (const row of this.signals) {
      if (row.marketId !== market.marketId || !after(row.detectedAt, since)) continue;
      const key = `${row.kind}|${row.mode}`;
      const entry = counts.get(key) ?? { kind: row.kind, mode: row.mode, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
    return Promise.resolve([...counts.values()]);
  }

  photoProofRequired(
    market: MarketContext,
    courierId: string,
    now: Temporal.Instant,
  ): Promise<boolean> {
    return Promise.resolve(
      [...this.cases.values()].some(
        (row) =>
          row.marketId === market.marketId &&
          row.courierId === courierId &&
          row.photoProofUntil !== null &&
          Temporal.Instant.compare(row.photoProofUntil, now) > 0,
      ),
    );
  }

  purge(market: MarketContext, before: Temporal.Instant): Promise<PurgeCounts> {
    const old = (at: Temporal.Instant) => Temporal.Instant.compare(at, before) < 0;
    const cases = [...this.cases.values()].filter(
      (row) =>
        row.marketId === market.marketId &&
        row.status === 'decided' &&
        row.decidedAt !== null &&
        old(row.decidedAt) &&
        (row.photoProofUntil === null || old(row.photoProofUntil)),
    );
    for (const row of cases) this.cases.delete(row.id);
    const gone = new Set(cases.map((row) => row.id as string));
    const keep = this.signals.filter(
      (row) =>
        row.marketId !== market.marketId ||
        (row.caseId === null ? !old(row.detectedAt) : !gone.has(row.caseId)),
    );
    const signals = this.signals.length - keep.length;
    this.signals.splice(0, this.signals.length, ...keep);
    const keptObservations = this.observations.filter(
      (row) => row.marketId !== market.marketId || !old(row.at),
    );
    const observations = this.observations.length - keptObservations.length;
    this.observations.splice(0, this.observations.length, ...keptObservations);
    return Promise.resolve({ signals, observations, cases: cases.length });
  }
}

/** Plain-text keys: the test can read which device or address a key names. */
export const plainKeys: IntegrityKeys = {
  device: (market, installId) => `d:${market}:${installId}`,
  address: (market, postcode, point) => `a:${market}:${postcode}:${point.lat.toFixed(4)}`,
};

/** Drop-offs and trails a test sets per delivery. */
export class FakeDeliveryReads implements DeliveryDropoffs, DeliveryTrails {
  readonly dropoffs = new Map<string, { readonly point: LatLng; readonly postcode: string }>();
  readonly trails = new Map<string, TrailPoint[]>();

  dropoff(_context: unknown, deliveryId: string) {
    return Promise.resolve(this.dropoffs.get(deliveryId));
  }

  trail(_context: unknown, deliveryId: string) {
    return Promise.resolve(this.trails.get(deliveryId) ?? []);
  }
}

/** A unit of work that runs the work at once (no database). */
export function directUnitOfWork(): UnitOfWork {
  return {
    run: async (_market, work) => work(),
    runOnce: fakeRunOnce(),
  };
}

export { ok };

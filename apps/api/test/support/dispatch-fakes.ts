import {
  geoPoint,
  type GeoPoint,
  type AuditEntry,
  type CallContext,
  type Clock,
  type IdGenerator,
  type Id,
  type MarketContext,
  type Money,
  type PendingEvent,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { JobAdvancer } from '../../src/modules/dispatch/application/job-advancer';
import { SmartRanking } from '../../src/modules/dispatch/application/smart-ranking';
import type {
  CourierAvailability,
  CourierProximity,
  DispatchSettingsProvider,
  CourierAccounts,
  CourierEmployment,
  CourierHoldRepository,
  CourierRanking,
  CourierRankingFacts,
  DispatchPauseRepository,
  PickupTravelTimes,
  SmartDispatchMetrics,
  DeliveryFacts,
  DeliveryForDispatch,
  DispatchJobRepository,
  OfferEarnings,
  OfferToPrice,
} from '../../src/modules/dispatch/application/ports';
import type { DispatchJob } from '../../src/modules/dispatch/domain/dispatch-job';
import { pauseHolds, type DispatchPause } from '../../src/modules/dispatch/domain/smart-dispatch';
import type {
  PlannerReads,
  RouteRepository,
} from '../../src/modules/dispatch/application/planner-ports';
import type { DispatchRoute } from '../../src/modules/dispatch/domain/route';
import type { PlanParcel } from '../../src/modules/dispatch/domain/route-planning';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import type { EventDelivery } from '../../src/platform/events/event-delivery';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { fakeRunOnce } from './fake-run-once';

/**
 * In-memory stand-ins for the dispatch use cases' ports, for suites without a database. The
 * PostgreSQL repository is covered by test/db/dispatch-repository.db-spec.ts.
 */
export class InMemoryDispatchJobs implements DispatchJobRepository {
  readonly jobs = new Map<string, DispatchJob>();

  private key(market: MarketContext, id: string): string {
    return `${market.marketId}|${id}`;
  }

  findById(market: MarketContext, id: Id<'DispatchJob'>) {
    return Promise.resolve(this.jobs.get(this.key(market, id)));
  }

  findByDelivery(market: MarketContext, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(
      [...this.jobs.values()].find(
        (job) => job.marketId === market.marketId && job.deliveryId === deliveryId,
      ),
    );
  }

  findByOffer(market: MarketContext, offerId: Id<'DispatchOffer'>) {
    return Promise.resolve(
      [...this.jobs.values()].find(
        (job) => job.marketId === market.marketId && job.offers.some((o) => o.id === offerId),
      ),
    );
  }

  findWithPendingOfferFor(market: MarketContext, courierId: Id<'Courier'>) {
    return Promise.resolve(
      [...this.jobs.values()].filter(
        (job) =>
          job.marketId === market.marketId &&
          job.offers.some((o) => o.courierId === courierId && o.status === 'PENDING'),
      ),
    );
  }

  findDue(market: MarketContext, now: Temporal.Instant, limit: number) {
    const due = [...this.jobs.values()]
      .filter(
        (job) =>
          job.marketId === market.marketId &&
          (job.status === 'WAITING' || job.status === 'OFFERING') &&
          job.nextActionAt !== undefined &&
          job.nextActionAt.epochMilliseconds <= now.epochMilliseconds,
      )
      .slice(0, limit)
      .map((job) => job.id);
    return Promise.resolve(due);
  }

  findParked(
    market: MarketContext,
    limit: number,
    areas?: { readonly resume: readonly string[]; readonly suggest: readonly string[] },
  ) {
    const parked = this.parked(market)
      .filter(
        (job) =>
          areas === undefined ||
          areas.resume.includes(job.requirements.serviceAreaCode) ||
          (areas.suggest.includes(job.requirements.serviceAreaCode) &&
            job.suggestion === undefined),
      )
      .slice(0, limit)
      .map((job) => job.id);
    return Promise.resolve(parked);
  }

  parkedAreas(market: MarketContext) {
    return Promise.resolve([
      ...new Set(this.parked(market).map((job) => job.requirements.serviceAreaCode)),
    ]);
  }

  private parked(market: MarketContext): DispatchJob[] {
    return [...this.jobs.values()].filter(
      (job) =>
        job.marketId === market.marketId &&
        job.status === 'OFFERING' &&
        job.nextActionAt === undefined &&
        job.manualOnly !== true,
    );
  }

  busyCouriers(market: MarketContext, courierIds: readonly Id<'Courier'>[], now: Temporal.Instant) {
    const asked = new Set<string>(courierIds);
    const busy = new Set<string>();
    for (const job of this.jobs.values()) {
      if (job.marketId !== market.marketId) continue;
      if (job.status === 'ASSIGNED' && job.assignment && asked.has(job.assignment.courierId)) {
        busy.add(job.assignment.courierId);
      }
      for (const offer of job.offers) {
        if (
          offer.status === 'PENDING' &&
          asked.has(offer.courierId) &&
          offer.expiresAt.epochMilliseconds > now.epochMilliseconds
        ) {
          busy.add(offer.courierId);
        }
      }
    }
    return Promise.resolve(busy as ReadonlySet<string>);
  }

  /** Couriers on a released route (stand-in for the routes table). */
  readonly onRoute = new Set<string>();

  commitments(market: MarketContext, courierIds: readonly Id<'Courier'>[], now: Temporal.Instant) {
    const asked = new Set<string>(courierIds);
    const offered = new Set<string>();
    const assigned = new Map<string, Id<'Delivery'>[]>();
    const jobs = [...this.jobs.values()]
      .filter((job) => job.marketId === market.marketId)
      .sort(
        (a, b) =>
          (a.assignment?.at.epochMilliseconds ?? 0) - (b.assignment?.at.epochMilliseconds ?? 0) ||
          (a.id < b.id ? -1 : 1),
      );
    for (const job of jobs) {
      if (job.status === 'ASSIGNED' && job.assignment && asked.has(job.assignment.courierId)) {
        const id = job.assignment.courierId;
        assigned.set(id, [...(assigned.get(id) ?? []), job.deliveryId]);
      }
      for (const offer of job.offers) {
        if (
          offer.status === 'PENDING' &&
          asked.has(offer.courierId) &&
          offer.expiresAt.epochMilliseconds > now.epochMilliseconds
        ) {
          offered.add(offer.courierId);
        }
      }
    }
    const onRoute = new Set([...this.onRoute].filter((id) => asked.has(id)));
    return Promise.resolve({ offered, assigned, onRoute });
  }

  /** Each `lockCouriers` call's ids, in order. */
  readonly locked: string[][] = [];
  /** Runs when a lock is taken: a test changes the jobs here, as a racing unit would have. */
  onLock: ((courierIds: readonly string[]) => void) | undefined;

  lockCouriers(_market: MarketContext, courierIds: readonly string[]) {
    this.locked.push([...courierIds]);
    this.onLock?.(courierIds);
    return Promise.resolve();
  }

  async insert(market: MarketContext, job: DispatchJob) {
    if (await this.findByDelivery(market, job.deliveryId)) return false;
    this.jobs.set(this.key(market, job.id), job);
    return true;
  }

  update(market: MarketContext, job: DispatchJob) {
    const stored = this.jobs.get(this.key(market, job.id));
    if (stored?.version !== job.version - 1) {
      return Promise.reject(new StaleAggregateError('dispatch-job', job.id));
    }
    this.jobs.set(this.key(market, job.id), job);
    return Promise.resolve();
  }
}

/**
 * A unit of work that runs the work once; events and audit rows appended in a refused unit are
 * dropped. `runOnce` keeps an in-memory inbox of the events handled.
 */
export class FakeUnitOfWork implements UnitOfWork {
  readonly #once = fakeRunOnce();

  constructor(
    private readonly outbox: RecordingOutbox,
    private readonly audit?: RecordingAudit,
  ) {}

  async run<T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) {
    const audited = this.audit?.entries.length ?? 0;
    const result = await this.runOutbox(work);
    if (!result.ok && this.audit) this.audit.entries.length = audited;
    return result;
  }

  runOnce<T, E>(market: MarketContext, delivery: EventDelivery, work: () => Promise<Result<T, E>>) {
    return this.#once(market, delivery, () => this.run(market, work));
  }

  private async runOutbox<T, E>(work: () => Promise<Result<T, E>>) {
    const mark = this.outbox.events.length;
    try {
      const result = await work();
      if (!result.ok) this.outbox.events.length = mark;
      return result;
    } catch (error) {
      this.outbox.events.length = mark;
      throw error;
    }
  }
}

export class RecordingOutbox implements OutboxWriter {
  readonly events: PendingEvent[] = [];

  append(_context: CallContext, events: readonly PendingEvent[]) {
    this.events.push(...events);
    return Promise.resolve();
  }

  types(): string[] {
    return this.events.map((event) => event.type);
  }

  take(): string[] {
    const types = this.types();
    this.events.length = 0;
    return types;
  }
}

export class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];

  record(_context: CallContext, entry: AuditEntry) {
    this.entries.push(entry);
    return Promise.resolve();
  }

  actions(): string[] {
    return this.entries.map((entry) => entry.action);
  }
}

/** Delivery's read for dispatch over a map of deliveries the test books. */
export class FakeDeliveryFacts implements DeliveryFacts {
  readonly deliveries = new Map<string, DeliveryForDispatch>();

  book(deliveryId: Id<'Delivery'>, overrides: Partial<DeliveryForDispatch> = {}): void {
    this.deliveries.set(deliveryId, {
      status: 'DISPATCHING',
      serviceAreaCode: 'area-1',
      // The pickup's suburb comes from delivery's geocode; the drop-off has none (booked by its
      // point, or delivery before handoff 34).
      pickup: {
        suburb: 'Pickup Vale',
        postcode: '4000',
        point: geoPoint(-27.47, 153.02),
      },
      dropoff: { postcode: '4101', point: geoPoint(-27.5, 153.05) },
      distanceMetres: 4200,
      weightGrams: 5000,
      volumeLitres: 20,
      temperature: 'chilled',
      vehicle: 'motorbike',
      ...overrides,
    });
  }

  forDispatch(_context: CallContext, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(this.deliveries.get(deliveryId));
  }
}

/** Identity's answer on courier accounts: the active ones are listed; `undefined` for a denial. */
export class FakeCourierAccounts implements CourierAccounts {
  readonly active = new Set<string>();
  denied = false;

  isActive(_context: CallContext, accountId: string) {
    return Promise.resolve(this.denied ? undefined : this.active.has(accountId));
  }
}

/** Fleet's employment type of each courier: contractor unless the test lists them otherwise. */
export class FakeCourierEmployment implements CourierEmployment {
  readonly types = new Map<string, 'employee' | 'contractor' | undefined>();

  employmentOf(_context: CallContext, courierId: Id<'Courier'>) {
    return Promise.resolve(this.types.has(courierId) ? this.types.get(courierId) : 'contractor');
  }
}

/** Payouts' quote for an offer: a fixed amount, or null; it records what it was asked. */
export class FakeOfferEarnings implements OfferEarnings {
  readonly asked: { readonly courier: string | null; readonly offer: OfferToPrice }[] = [];
  amount: Money | null = null;

  forOffer(context: CallContext, offer: OfferToPrice) {
    const { actor } = context;
    this.asked.push({ courier: actor.kind === 'authenticated' ? actor.accountId : null, offer });
    const amount = this.amount;
    if (amount === null) return Promise.resolve(null);
    const zero = { amount: 0n, currency: amount.currency } as Money;
    return Promise.resolve({
      base: amount,
      distance: zero,
      coldChain: zero,
      boost: zero,
      tax: zero,
      total: amount,
    });
  }
}

/** In-memory routes and the planner's read over {@link InMemoryDispatchJobs} (handoff 65). */
export class InMemoryRoutes implements RouteRepository, PlannerReads {
  readonly routes = new Map<string, DispatchRoute>();

  constructor(private readonly jobs: InMemoryDispatchJobs) {}

  private of(market: MarketContext): DispatchRoute[] {
    return [...this.routes.values()].filter((route) => route.marketId === market.marketId);
  }

  findById(market: MarketContext, id: Id<'DispatchRoute'>) {
    return Promise.resolve(this.of(market).find((route) => route.id === id));
  }

  findByDelivery(market: MarketContext, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(
      this.of(market).find((route) => route.stops.some((s) => s.deliveryId === deliveryId)),
    );
  }

  findOnDate(market: MarketContext, date: Temporal.PlainDate, area: string | undefined) {
    return Promise.resolve(
      this.of(market).filter(
        (route) =>
          route.date.equals(date) && (area === undefined || route.serviceAreaCode === area),
      ),
    );
  }

  findActiveFor(market: MarketContext, courierId: Id<'Courier'>) {
    return Promise.resolve(
      this.of(market)
        .filter(
          (route) =>
            route.courierId === courierId &&
            (route.status === 'RELEASED' || route.status === 'IN_PROGRESS'),
        )
        .sort((a, b) => a.window.start.epochMilliseconds - b.window.start.epochMilliseconds),
    );
  }

  findPlannedPastCutOff(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.of(market)
        .filter(
          (route) =>
            route.status === 'PLANNED' &&
            route.window.cutOffAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map((route) => route.id),
    );
  }

  insert(_market: MarketContext, route: DispatchRoute) {
    this.assertOneRoutePerDelivery(route);
    this.routes.set(route.id, route);
    return Promise.resolve();
  }

  update(_market: MarketContext, route: DispatchRoute) {
    const stored = this.routes.get(route.id);
    if (stored?.version !== route.version - 1) {
      return Promise.reject(new StaleAggregateError('dispatch-route', route.id));
    }
    this.assertOneRoutePerDelivery(route);
    this.routes.set(route.id, route);
    return Promise.resolve();
  }

  delete(_market: MarketContext, route: DispatchRoute) {
    const stored = this.routes.get(route.id);
    if (stored?.version !== route.version || stored.status !== 'PLANNED') {
      return Promise.reject(new StaleAggregateError('dispatch-route', route.id));
    }
    this.routes.delete(route.id);
    return Promise.resolve();
  }

  unplanned(
    market: MarketContext,
    range: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    area: string | undefined,
    limit: number,
  ) {
    const parcels: PlanParcel[] = [];
    for (const job of this.jobs.jobs.values()) {
      const plan = job.plan;
      if (job.marketId !== market.marketId || job.status !== 'WAITING') continue;
      if (plan === undefined || job.routeId !== undefined) continue;
      if (area !== undefined && job.requirements.serviceAreaCode !== area) continue;
      const start = plan.window.start.epochMilliseconds;
      if (start < range.from.epochMilliseconds || start >= range.to.epochMilliseconds) continue;
      parcels.push({
        deliveryId: job.deliveryId,
        serviceAreaCode: job.requirements.serviceAreaCode,
        pickup: job.requirements.pickup,
        dropoff: plan.dropoff,
        minimumVehicle: job.requirements.minimumVehicle,
        weightGrams: job.requirements.weightGrams,
        volumeLitres: job.requirements.volumeLitres,
        temperature: job.requirements.temperature,
        window: plan.window,
      });
    }
    return Promise.resolve(parcels.slice(0, limit));
  }

  /** The database's unique (market, delivery) on route stops. */
  private assertOneRoutePerDelivery(route: DispatchRoute): void {
    for (const other of this.routes.values()) {
      if (other.id === route.id || other.marketId !== route.marketId) continue;
      if (other.stops.some((s) => route.stops.some((t) => t.deliveryId === s.deliveryId))) {
        throw new Error('route_stops_market_id_delivery_id_key');
      }
    }
  }
}

/** Pauses in memory (handoff 80). */
export class InMemoryPauses implements DispatchPauseRepository {
  readonly pauses: DispatchPause[] = [];

  active(market: MarketContext, now: Temporal.Instant) {
    void market;
    return Promise.resolve(this.pauses.filter((pause) => pauseHolds(pause, now)));
  }

  lapsed(_market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.pauses
        .filter(
          (pause) =>
            pause.endedAt === null &&
            pause.resumeAt !== null &&
            pause.resumeAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit),
    );
  }

  findById(_market: MarketContext, id: Id<'DispatchPause'>) {
    return Promise.resolve(this.pauses.find((pause) => pause.id === id));
  }

  insert(_market: MarketContext, pause: DispatchPause) {
    this.pauses.push(pause);
    return Promise.resolve();
  }

  end(_market: MarketContext, id: Id<'DispatchPause'>, _by: string, at: Temporal.Instant) {
    const index = this.pauses.findIndex((pause) => pause.id === id && pause.endedAt === null);
    if (index < 0) return Promise.resolve(false);
    this.pauses[index] = { ...(this.pauses[index] as DispatchPause), endedAt: at };
    return Promise.resolve(true);
  }
}

/** Couriers kept out of automatic dispatch, in memory. */
export class InMemoryHolds implements CourierHoldRepository {
  readonly heldIds = new Map<string, Temporal.Instant>();

  held(_market: MarketContext, courierIds: readonly string[]) {
    return Promise.resolve(
      new Set(courierIds.filter((id) => this.heldIds.has(id))) as ReadonlySet<string>,
    );
  }

  list(_market: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.heldIds.entries()]
        .slice(0, limit)
        .map(([courierId, setAt]) => ({ courierId, setAt })),
    );
  }

  set(
    _market: MarketContext,
    courierId: Id<'Courier'>,
    held: boolean,
    _by: string,
    at: Temporal.Instant,
  ) {
    const had = this.heldIds.has(courierId);
    if (held) this.heldIds.set(courierId, at);
    else this.heldIds.delete(courierId);
    return Promise.resolve(had !== held);
  }
}

/** Fleet's ranking facts from a map the test fills; unknown couriers have no history. */
export class FakeCourierRanking implements CourierRanking {
  readonly facts = new Map<string, CourierRankingFacts>();

  factsOf(_context: CallContext, courierIds: readonly Id<'Courier'>[]) {
    return Promise.resolve(
      new Map(
        courierIds.flatMap((id) => {
          const known = this.facts.get(id);
          return known === undefined ? [] : [[id, known] as const];
        }),
      ),
    );
  }
}

/**
 * Travel times: straight line at 30 km/h on the great circle; road answers from a map per
 * source (seconds per courier point key), or a source that is down.
 */
export class FakeTravelTimes implements PickupTravelTimes {
  readonly road = new Map<string, Map<string, number>>();
  readonly down = new Set<string>();
  readonly asked: { source: string; origins: number }[] = [];

  secondsTo(
    _market: MarketContext,
    origins: readonly GeoPoint[],
    _destination: GeoPoint,
    _vehicle: string,
    source: 'osrm' | 'google',
  ) {
    this.asked.push({ source, origins: origins.length });
    if (this.down.has(source)) return Promise.resolve(undefined);
    const table = this.road.get(source);
    return Promise.resolve(origins.map((point) => table?.get(`${point.lat},${point.lng}`) ?? null));
  }

  straightSeconds(_market: MarketContext, from: GeoPoint, to: GeoPoint) {
    const metres = Math.hypot((from.lat - to.lat) * 111_000, (from.lng - to.lng) * 99_000);
    return metres / (30 / 3.6);
  }
}

/** Metrics in memory: each call as a line. */
export class RecordingMetrics implements SmartDispatchMetrics {
  readonly lines: string[] = [];

  shadowCompared(marketId: string, feature: string, agreed: boolean) {
    this.lines.push(`shadow ${marketId} ${feature} ${agreed}`);
  }

  etaSource(marketId: string, kind: string) {
    this.lines.push(`eta ${marketId} ${kind}`);
  }

  etaFallback(marketId: string, source: string) {
    this.lines.push(`fallback ${marketId} ${source}`);
  }

  timeToAccept(marketId: string, seconds: number) {
    this.lines.push(`accept ${marketId} ${seconds}`);
  }

  pickupEtaError(marketId: string, seconds: number) {
    this.lines.push(`eta-error ${marketId} ${seconds}`);
  }

  jobEnded(marketId: string, outcome: string) {
    this.lines.push(`ended ${marketId} ${outcome}`);
  }

  assignedTo(marketId: string, employed: boolean, method: string) {
    this.lines.push(`assigned ${marketId} ${employed} ${method}`);
  }

  busyChosen(marketId: string, kind: string) {
    this.lines.push(`busy ${marketId} ${kind}`);
  }

  batchRun(marketId: string, jobs: number, matched: number) {
    this.lines.push(`batch ${marketId} ${jobs} ${matched}`);
  }
}

/** The smart dispatch fakes a JobAdvancer needs, for tests that leave them at their defaults. */
export interface SmartFakes {
  readonly pauses: InMemoryPauses;
  readonly holds: InMemoryHolds;
  readonly ranking: FakeCourierRanking;
  readonly travel: FakeTravelTimes;
  readonly metrics: RecordingMetrics;
}

export function smartFakes(): SmartFakes {
  return {
    pauses: new InMemoryPauses(),
    holds: new InMemoryHolds(),
    ranking: new FakeCourierRanking(),
    travel: new FakeTravelTimes(),
    metrics: new RecordingMetrics(),
  };
}

/** A JobAdvancer over the given ports (handoff 80 added ranking, pauses and metrics). */
export function makeAdvancer(
  jobs: DispatchJobRepository,
  settings: DispatchSettingsProvider,
  availability: CourierAvailability,
  proximity: CourierProximity,
  facts: DeliveryFacts,
  outbox: OutboxWriter,
  unitOfWork: UnitOfWork,
  ids: IdGenerator,
  clock: Clock,
  smart: SmartFakes = smartFakes(),
): JobAdvancer {
  const ranking = new SmartRanking(
    availability,
    proximity,
    smart.ranking,
    smart.travel,
    jobs,
    smart.holds,
    smart.metrics,
    unitOfWork,
    clock,
    facts,
  );
  return new JobAdvancer(
    jobs,
    settings,
    smart.pauses,
    facts,
    outbox,
    unitOfWork,
    ids,
    clock,
    ranking,
    smart.metrics,
  );
}

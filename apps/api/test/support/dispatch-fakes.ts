import {
  geoPoint,
  type AuditEntry,
  type CallContext,
  type Id,
  type MarketContext,
  type Money,
  type PendingEvent,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type {
  CourierAccounts,
  DeliveryFacts,
  DeliveryForDispatch,
  DispatchJobRepository,
  OfferEarnings,
  OfferToPrice,
} from '../../src/modules/dispatch/application/ports';
import type { DispatchJob } from '../../src/modules/dispatch/domain/dispatch-job';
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

  findParked(market: MarketContext, limit: number) {
    const parked = [...this.jobs.values()]
      .filter(
        (job) =>
          job.marketId === market.marketId &&
          job.status === 'OFFERING' &&
          job.nextActionAt === undefined,
      )
      .slice(0, limit)
      .map((job) => job.id);
    return Promise.resolve(parked);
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

/** Payouts' quote for an offer: a fixed amount, or null; it records what it was asked. */
export class FakeOfferEarnings implements OfferEarnings {
  readonly asked: { readonly courier: string | null; readonly offer: OfferToPrice }[] = [];
  amount: Money | null = null;

  forOffer(context: CallContext, offer: OfferToPrice) {
    const { actor } = context;
    this.asked.push({ courier: actor.kind === 'authenticated' ? actor.accountId : null, offer });
    return Promise.resolve(this.amount);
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

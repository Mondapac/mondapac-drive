import {
  ok,
  Temporal,
  type CallContext,
  type Clock,
  type Id,
  type IdGenerator,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { routeDissolvedAudit, routeReleasedAudit } from '../domain/audit-actions';
import { assignManually, releaseHold, type DispatchJob } from '../domain/dispatch-job';
import { DispatchDomainError } from '../domain/errors';
import { ROUTE_RELEASED } from '../domain/events/dispatch-events';
import type { VehicleType } from '../domain/courier';
import { parcelsOf, releaseRoute, type DispatchRoute } from '../domain/route';
import {
  estimateRoute,
  keepsPrecedence,
  orderVisits,
  pointsOf,
  straightTravel,
  tableTravel,
  type PlanParcel,
  type PlannerSettings,
  type Travel,
  type TravelTable,
} from '../domain/route-planning';
import type { DispatchFailure } from './failure';
import type {
  PlannerMatrices,
  PlannerMetrics,
  PlannerReads,
  PlannerSettingsProvider,
  RouteRepository,
} from './planner-ports';
import type { CourierAccounts, DispatchJobRepository } from './ports';

/** What the planner's use cases share (handoff 65). */
export interface PlannerDependencies {
  readonly routes: RouteRepository;
  readonly jobs: DispatchJobRepository;
  readonly reads: PlannerReads;
  readonly settings: PlannerSettingsProvider;
  readonly couriers: CourierAccounts;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly unitOfWork: UnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Road matrices (handoff 83); absent, every route keeps the straight line. */
  readonly matrices?: PlannerMatrices;
  readonly metrics?: PlannerMetrics;
}

export const courierNotActive: DispatchFailure = {
  code: 'dispatch.courier-not-active',
  message: 'The courier is not an active courier of this Market',
};

/**
 * The courier a planned route would be released to, read again just before the release and
 * checked active with identity (Hassan, package 65: an account disabled after it was named must
 * not get the route). `undefined` when the route is gone, not planned, empty or has no courier;
 * `null` when its courier is no longer active.
 */
export async function activeCourierOf(
  context: CallContext,
  routeId: Id<'DispatchRoute'>,
  deps: Pick<PlannerDependencies, 'routes' | 'couriers' | 'unitOfWork'>,
): Promise<{ courierId: Id<'Courier'> } | null | undefined> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.routes.findById(market, routeId)),
    { readOnly: true },
  );
  const route = read.ok ? read.value : undefined;
  if (route === undefined || route.status !== 'PLANNED') return undefined;
  if (route.courierId === undefined || route.stops.length === 0) return undefined;
  const active = await deps.couriers.isActive(context, route.courierId);
  return active === true ? { courierId: route.courierId } : null;
}

export function routeNotFound(): DispatchFailure {
  return { code: 'route.not-found', message: 'No such route' };
}

export function invalidInput(message: string): DispatchFailure {
  return { code: 'route.invalid', message };
}

/** A local day `YYYY-MM-DD`, or undefined. */
export function parseDay(value: string): Temporal.PlainDate | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return undefined;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return undefined;
  }
}

/** The planner's facts of a waiting scheduled job, or a refusal when it cannot be planned. */
export function parcelOfJob(job: DispatchJob): PlanParcel {
  if (job.status !== 'WAITING' || job.plan === undefined) {
    throw new DispatchDomainError(
      'route.not-plannable',
      'Only a scheduled delivery that is not yet offered can be planned',
    );
  }
  return {
    deliveryId: job.deliveryId,
    serviceAreaCode: job.requirements.serviceAreaCode,
    pickup: job.requirements.pickup,
    dropoff: job.plan.dropoff,
    minimumVehicle: job.requirements.minimumVehicle,
    weightGrams: job.requirements.weightGrams,
    volumeLitres: job.requirements.volumeLitres,
    temperature: job.requirements.temperature,
    window: job.plan.window,
  };
}

const ids = (route: DispatchRoute): Id[] => route.stops.map((stop) => stop.deliveryId as Id);

/**
 * Releases the route inside the caller's read-write unit: every delivery on it is assigned to the
 * route's courier (offers out are withdrawn, `dispatch.courier-assigned` is published for each),
 * the route becomes RELEASED and one audit row names who released it. A delivery its courier
 * already has is left as it is.
 */
export async function releaseInUnit(
  context: CallContext,
  route: DispatchRoute,
  deps: Pick<PlannerDependencies, 'routes' | 'jobs' | 'outbox' | 'audit'>,
  now: Temporal.Instant,
): Promise<Result<DispatchRoute, DispatchFailure>> {
  const { market } = context;
  const released = releaseRoute(route, now);
  const courierId = released.courierId!;
  for (const stop of released.stops) {
    const job = await deps.jobs.findByDelivery(market, stop.deliveryId);
    if (job === undefined) {
      throw new DispatchDomainError('dispatch.not-found', 'A delivery on the route has no job');
    }
    if (job.assignment?.courierId === courierId) continue;
    const change = assignManually(job, courierId, released.vehicle, now);
    await deps.jobs.update(market, change.job);
    await deps.outbox.append(context, change.events);
  }
  await deps.routes.update(market, released);
  await deps.outbox.append(context, [
    ROUTE_RELEASED.record({
      aggregateId: released.id,
      aggregateVersion: released.version,
      occurredAt: now,
      payload: { routeId: released.id, courierId, stops: released.stops.length },
    }),
  ]);
  await deps.audit.record(
    context,
    routeReleasedAudit.entry(route.id, {
      before: { status: 'planned' },
      after: {
        status: 'released',
        courierId: courierId,
        vehicle: released.vehicle,
        deliveryIds: ids(released),
      },
    }),
  );
  return ok(released);
}

/**
 * Deletes a planned route inside the caller's read-write unit: each delivery on it waits for its
 * own opening again (or opens on the next sweep when that has passed). Audited.
 */
export async function dissolveInUnit(
  context: CallContext,
  route: DispatchRoute,
  deps: Pick<PlannerDependencies, 'routes' | 'jobs' | 'audit'>,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  await deps.routes.delete(market, route);
  for (const stop of route.stops) {
    const job = await deps.jobs.findByDelivery(market, stop.deliveryId);
    if (job === undefined || job.routeId !== route.id) continue;
    await deps.jobs.update(market, releaseHold(job, now));
  }
  await deps.audit.record(
    context,
    routeDissolvedAudit.entry(route.id, {
      before: { status: 'planned', deliveryIds: ids(route) },
      after: { status: 'dissolved' },
    }),
  );
}

/** A group of parcels one road matrix is asked for, and the vehicle that drives it. */
export interface MatrixGroup {
  readonly parcels: readonly Pick<PlanParcel, 'pickup' | 'dropoff'>[];
  readonly vehicle: VehicleType;
}

/**
 * The road tables of groups of parcels (handoff 83), one OSRM matrix per group, asked in parallel
 * and outside any unit of work (no transaction waits on the network), at most the Market's
 * `maxCallsPerRequest` (OSRM itself queues past its `concurrency`). None when the Market's
 * road matrix is off or there is no OSRM; a group that falls back (too many points, a timeout,
 * the breaker open) has none, and its legs stay straight. Each answer is counted.
 */
export async function roadTables(
  context: CallContext,
  groups: readonly MatrixGroup[],
  settings: Pick<PlannerSettings, 'roadMatrix'>,
  deps: Pick<PlannerDependencies, 'matrices' | 'metrics'>,
): Promise<TravelTable[]> {
  const matrices = deps.matrices;
  if (matrices === undefined || settings.roadMatrix.state === 'off') return [];
  const { market } = context;
  const asked = groups
    .filter((group) => group.vehicle !== 'bicycle')
    .map((group) => pointsOf(group.parcels))
    .filter((points) => points.length >= 2);
  // One request asks at most the Market's cap (Hassan M1); the routes past it stay straight.
  const cap = settings.roadMatrix.maxCallsPerRequest;
  for (let i = cap; i < asked.length; i += 1) {
    deps.metrics?.matrix(market.marketId, 'too-many-points');
  }
  const answers = await Promise.all(
    asked.slice(0, cap).map(async (points): Promise<TravelTable | undefined> => {
      const answer = await matrices.matrixOf(market, points, 'car');
      if (answer.kind === 'fallback') {
        deps.metrics?.matrix(market.marketId, answer.reason);
        return undefined;
      }
      deps.metrics?.matrix(market.marketId, answer.cached ? 'cached' : 'road');
      return { points, seconds: answer.matrix.seconds, metres: answer.matrix.metres };
    }),
  );
  return answers.filter((table): table is TravelTable => table !== undefined);
}

/**
 * How the planner travels in one call (handoff 83): `road` is travel on the road tables (legs
 * they do not hold stay straight), `order` is what routes are ordered and timed on: the road
 * when the Market's matrix is on, else the straight line (undefined).
 */
export interface PlannerTravel {
  readonly state: PlannerSettings['roadMatrix']['state'];
  readonly road: Travel | undefined;
  readonly order: Travel | undefined;
}

export function plannerTravel(
  settings: Pick<PlannerSettings, 'roadMatrix' | 'roadFactor' | 'averageSpeedKmh'>,
  tables: readonly TravelTable[],
): PlannerTravel {
  const state = settings.roadMatrix.state;
  const road =
    state === 'off' || tables.length === 0
      ? undefined
      : tableTravel(tables, straightTravel(settings));
  return { state, road, order: state === 'on' ? road : undefined };
}

/** The travel a route of this vehicle uses: a bicycle keeps the straight line (no OSRM profile). */
export function travelOfRoute(
  travel: PlannerTravel | undefined,
  vehicle: VehicleType,
): PlannerTravel | undefined {
  if (travel === undefined || vehicle !== 'bicycle') return travel;
  return { state: travel.state, road: undefined, order: undefined };
}

/**
 * The route after the planner ordered it (handoff 83). On: its visits ordered again on road
 * minutes (pickup before drop-off kept). Shadow: unchanged, and the road minutes a road order
 * would save over the straight-line order are counted. Off, or without road tables: unchanged.
 */
export function roadOrdered(
  context: CallContext,
  route: DispatchRoute,
  travel: PlannerTravel | undefined,
  settings: PlannerSettings,
  deps: Pick<PlannerDependencies, 'metrics'>,
): DispatchRoute {
  const own = travelOfRoute(travel, route.vehicle);
  const road = own?.road;
  if (own === undefined || road === undefined || route.stops.length === 0) return route;
  const parcels = parcelsOf(route);
  const visits = orderVisits(parcels, road);
  if (own.state === 'shadow') {
    const straightMinutes = estimateRoute(
      parcels,
      route.visits,
      route.window.start,
      settings,
      road,
    ).minutes;
    const roadMinutes = estimateRoute(parcels, visits, route.window.start, settings, road).minutes;
    deps.metrics?.shadowSaved(context.market.marketId, Math.max(0, straightMinutes - roadMinutes));
    return route;
  }
  if (own.state !== 'on' || !keepsPrecedence(visits) || visits.length !== route.visits.length) {
    return route;
  }
  return { ...route, visits };
}

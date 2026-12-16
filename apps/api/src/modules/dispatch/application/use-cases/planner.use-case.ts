import {
  err,
  ok,
  parseId,
  Temporal,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ROUTE_PLAN, ROUTE_VIEW } from '../../contracts/permissions';
import { routeCourierAssignedAudit, routeLockChangedAudit } from '../../domain/audit-actions';
import type { VehicleType } from '../../domain/courier';
import { holdForRoute, releaseHold } from '../../domain/dispatch-job';
import {
  addStop,
  assertDeletable,
  assignRouteCourier,
  isPastCutOff,
  isReplannable,
  parcelsOf,
  routePoints,
  planRoute,
  removeStop,
  setRouteLock,
  type DispatchRoute,
} from '../../domain/route';
import {
  autoPlan,
  estimateRoute,
  windowOf,
  windowsOn,
  type PlanParcel,
  type PlannerSettings,
  type PlannerWindow,
  type RouteEstimate,
} from '../../domain/route-planning';
import type { MapLine, MapLines, RouteRepository } from '../planner-ports';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isAdmin } from '../callers';
import { accessDenied, jobNotFound, refusingBrokenRules, type DispatchFailure } from '../failure';
import {
  dissolveInUnit,
  activeCourierOf,
  courierNotActive,
  invalidInput,
  parcelOfJob,
  parseDay,
  releaseInUnit,
  routeNotFound,
  type PlannerDependencies,
} from '../route-planning';

/** The most unplanned deliveries one day read returns (and one auto-plan run plans). */
export const MAX_PLANNER_DELIVERIES = 400;

/** A route as the planner shows it: its stops, visit order, estimate and load. */
export interface RouteView {
  readonly route: DispatchRoute;
  readonly estimate: RouteEstimate;
  readonly load: {
    readonly weightGrams: number;
    readonly volumeLitres: number;
    readonly maxWeightGrams: number;
    readonly maxVolumeLitres: number;
  };
  readonly pastCutOff: boolean;
}

export interface PlannerWindowView extends PlannerWindow {
  readonly pastCutOff: boolean;
  readonly unplanned: readonly PlanParcel[];
  readonly routes: readonly RouteView[];
}

export interface PlannerDay {
  readonly date: Temporal.PlainDate;
  readonly timeZone: string;
  readonly serviceAreas: readonly string[];
  readonly rules: Pick<
    PlannerSettings,
    'cutOffMinutes' | 'maxStopsPerRoute' | 'serviceMinutesPerStop' | 'averageSpeedKmh'
  >;
  readonly windows: readonly PlannerWindowView[];
  /** Scheduled deliveries of the day whose window starts outside every planner window. */
  readonly outsideWindows: readonly PlanParcel[];
  readonly truncated: boolean;
}

export function viewOf(
  route: DispatchRoute,
  settings: PlannerSettings,
  now: Temporal.Instant,
): RouteView {
  const parcels = parcelsOf(route);
  const limits = settings.vehicles[route.vehicle];
  return {
    route,
    estimate: estimateRoute(parcels, route.visits, route.window.start, settings),
    load: {
      weightGrams: parcels.reduce((sum, p) => sum + p.weightGrams, 0),
      volumeLitres: parcels.reduce((sum, p) => sum + p.volumeLitres, 0),
      maxWeightGrams: limits?.maxWeightGrams ?? 0,
      maxVolumeLitres: limits?.maxVolumeLitres ?? 0,
    },
    pastCutOff: isPastCutOff(route, now),
  };
}

/** The route views of one call: the Market's planner settings and the clock read once. */
function viewer(
  deps: PlannerDependencies,
  context: CallContext,
): (route: DispatchRoute) => RouteView {
  const settings = deps.settings.get(context.market.marketId);
  const now = deps.clock.now();
  return (route) => viewOf(route, settings, now);
}

function checkedArea(
  deps: PlannerDependencies,
  context: CallContext,
  area: string | undefined,
): string | undefined | DispatchFailure {
  if (area === undefined) return undefined;
  return deps.settings.serviceAreas(context.market.marketId).includes(area)
    ? area
    : invalidInput('Unknown service area');
}

const isFailure = (value: unknown): value is DispatchFailure =>
  typeof value === 'object' && value !== null && 'code' in value;

/** One audit row when a change made by hand locked the route (package 81). */
async function auditLockedByHand(
  deps: PlannerDependencies,
  context: CallContext,
  before: DispatchRoute,
  after: DispatchRoute,
): Promise<void> {
  if (before.locked || !after.locked) return;
  await deps.audit.record(
    context,
    routeLockChangedAudit.entry(after.id, {
      before: { locked: false },
      after: { locked: true, cause: 'manual-edit' },
    }),
  );
}

export interface ViewPlannerDayInput {
  readonly date: string;
  readonly serviceArea?: string;
}

/**
 * The planner's day (handoff 65): the Market's windows on that local day, each with its cut-off,
 * the scheduled deliveries still unplanned and the routes with their visit order, estimate and
 * load. Drop-off points are the job's coarse grid (the offer's precision). Rule `permissions
 * [dispatch.route.view]`, admins only.
 */
export class ViewPlannerDay extends UseCase<ViewPlannerDayInput, PlannerDay, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-planner-day',
    rule: { kind: 'permissions', allOf: [ROUTE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewPlannerDayInput,
  ): Promise<Result<PlannerDay, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const date = parseDay(input.date);
    if (date === undefined) return err(invalidInput('The date is YYYY-MM-DD'));
    const area = checkedArea(this.deps, context, input.serviceArea);
    if (isFailure(area)) return err(area);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const now = this.deps.clock.now();
    const from = date.toZonedDateTime({ timeZone: settings.timeZone }).toInstant();
    const to = date.add({ days: 1 }).toZonedDateTime({ timeZone: settings.timeZone }).toInstant();
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          parcels: await this.deps.reads.unplanned(
            market,
            { from, to },
            area,
            MAX_PLANNER_DELIVERIES + 1,
          ),
          routes: await this.deps.routes.findOnDate(market, date, area),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const parcels = read.value.parcels.slice(0, MAX_PLANNER_DELIVERIES);
    const windows = windowsOn(date, settings);
    const placed = new Set<string>();
    const views: PlannerWindowView[] = windows.map((window) => {
      const unplanned = parcels.filter((parcel) => {
        const found = windowOf(parcel.window.start, settings);
        return (
          found !== undefined && found.window.index === window.index && found.date.equals(date)
        );
      });
      unplanned.forEach((parcel) => placed.add(parcel.deliveryId));
      return {
        ...window,
        pastCutOff: Temporal.Instant.compare(now, window.cutOffAt) >= 0,
        unplanned,
        routes: read.value.routes
          .filter((route) => route.window.index === window.index)
          .map((route) => viewOf(route, settings, now)),
      };
    });
    return ok({
      date,
      timeZone: settings.timeZone,
      serviceAreas: this.deps.settings.serviceAreas(market.marketId),
      rules: {
        cutOffMinutes: settings.cutOffMinutes,
        maxStopsPerRoute: settings.maxStopsPerRoute,
        serviceMinutesPerStop: settings.serviceMinutesPerStop,
        averageSpeedKmh: settings.averageSpeedKmh,
      },
      windows: views,
      outsideWindows: parcels.filter((parcel) => !placed.has(parcel.deliveryId)),
      truncated: read.value.parcels.length > MAX_PLANNER_DELIVERIES,
    });
  }
}

/** The window `index` of local day `date`, or a refusal. */
function windowAt(
  date: string,
  index: number,
  settings: PlannerSettings,
): { date: Temporal.PlainDate; window: PlannerWindow } | DispatchFailure {
  const day = parseDay(date);
  if (day === undefined) return invalidInput('The date is YYYY-MM-DD');
  const window = windowsOn(day, settings)[index];
  if (window === undefined) return invalidInput('No such window');
  return { date: day, window };
}

export interface AutoPlanInput {
  readonly date: string;
  readonly windowIndex: number;
  readonly serviceArea: string;
}

export interface AutoPlanResult {
  readonly routes: readonly RouteView[];
  readonly unplaced: readonly Id<'Delivery'>[];
  /** Locked routes of the window and area auto-plan left as they are (package 81). */
  readonly kept: number;
}

/**
 * Plans a window's deliveries of one service area into routes (handoff 65): sweep by angle, each
 * route filled while one vehicle carries it, it holds at most the Market's stops and its estimate
 * fits the window; visits by nearest neighbour then 2-opt. Each planned delivery is held back
 * from offering. Re-planning (package 81): the window's unlocked planned routes of the area are
 * dissolved (audited) and their deliveries planned again with the unplanned ones; a locked route
 * and its deliveries are never touched, so what a dispatcher arranged by hand stays. Before the
 * cut-off only. Rule `permissions [dispatch.route.plan]`, admins only.
 */
export class AutoPlanWindow extends UseCase<AutoPlanInput, AutoPlanResult, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.auto-plan-window',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AutoPlanInput,
  ): Promise<Result<AutoPlanResult, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const area = checkedArea(this.deps, context, input.serviceArea);
    if (isFailure(area)) return err(area);
    const at = windowAt(input.date, input.windowIndex, settings);
    if (isFailure(at)) return err(at);
    const { routes, jobs, reads, unitOfWork, ids, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const now = clock.now();
        if (isPastCutOff(at, now)) {
          return err({ code: 'route.past-cut-off', message: "The window's cut-off has passed" });
        }
        const unplanned = await reads.unplanned(
          market,
          { from: at.window.start, to: at.window.end },
          area,
          MAX_PLANNER_DELIVERIES,
        );
        const existing = (await routes.findOnDate(market, at.date, input.serviceArea)).filter(
          (route) => route.window.index === at.window.index,
        );
        const replaced = existing.filter(isReplannable);
        // The unlocked routes let their deliveries go first; they are planned again below.
        for (const route of replaced) await dissolveInUnit(context, route, this.deps, now);
        const parcels = [...unplanned, ...replaced.flatMap(parcelsOf)];
        const plan = autoPlan(parcels, at.window, settings);
        const made: DispatchRoute[] = [];
        for (const group of plan.routes) {
          const route = planRoute(
            {
              id: ids.next<'DispatchRoute'>(),
              marketId: market.marketId,
              serviceAreaCode: input.serviceArea,
              date: at.date,
              window: at.window,
              vehicle: group.vehicle,
              parcels: group.parcels,
            },
            now,
            settings,
          );
          await routes.insert(market, route);
          for (const parcel of group.parcels) {
            const job = await jobs.findByDelivery(market, parcel.deliveryId);
            if (job === undefined) return err(jobNotFound());
            await jobs.update(market, holdForRoute(job, route.id));
          }
          made.push(route);
        }
        const see = viewer(this.deps, context);
        return ok({
          routes: made.map(see),
          unplaced: plan.unplaced,
          kept: existing.length - replaced.length,
        });
      }),
    );
  }
}

export interface CreateRouteInput {
  readonly date: string;
  readonly windowIndex: number;
  readonly serviceArea: string;
  readonly vehicle: VehicleType;
}

/**
 * An empty planned route a dispatcher fills by moving deliveries onto it. Before the cut-off
 * only. Rule `permissions [dispatch.route.plan]`, admins only.
 */
export class CreateRoute extends UseCase<CreateRouteInput, RouteView, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.create-route',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CreateRouteInput,
  ): Promise<Result<RouteView, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const area = checkedArea(this.deps, context, input.serviceArea);
    if (isFailure(area)) return err(area);
    if (settings.vehicles[input.vehicle] === undefined) {
      return err(invalidInput('The Market has no such vehicle'));
    }
    const at = windowAt(input.date, input.windowIndex, settings);
    if (isFailure(at)) return err(at);
    const { routes, unitOfWork, ids, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const route = planRoute(
          {
            id: ids.next<'DispatchRoute'>(),
            marketId: market.marketId,
            serviceAreaCode: input.serviceArea,
            date: at.date,
            window: at.window,
            vehicle: input.vehicle,
            parcels: [],
            // Made by hand: kept out of auto-plan when the Market locks manual edits.
            locked: settings.lockManualEdits,
          },
          clock.now(),
          settings,
        );
        await routes.insert(market, route);
        return ok(viewer(this.deps, context)(route));
      }),
    );
  }
}

export interface MoveStopInput {
  readonly deliveryId: string;
  /** The planned route to put it on; null takes it off any route (back to unplanned). */
  readonly routeId: string | null;
}

export interface MoveStopResult {
  readonly from: RouteView | null;
  readonly to: RouteView | null;
}

/**
 * Moves a scheduled delivery onto a planned route, between two, or off any route (handoff 65's
 * drag): both routes reorder their visits, a route without a courier may grow into a larger
 * vehicle, and the delivery is held back from offering while it is on a route. Before the
 * cut-off only. Rule `permissions [dispatch.route.plan]`, admins only.
 */
export class MoveStop extends UseCase<MoveStopInput, MoveStopResult, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.move-stop',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MoveStopInput,
  ): Promise<Result<MoveStopResult, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    let targetId: Id<'DispatchRoute'> | null = null;
    if (input.routeId !== null) {
      const parsed = parseId<'DispatchRoute'>(input.routeId);
      if (!parsed.ok) return err(routeNotFound());
      targetId = parsed.value;
    }
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const { routes, jobs, unitOfWork, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules<MoveStopResult>(async () => {
        const now = clock.now();
        const job = await jobs.findByDelivery(market, deliveryId.value);
        if (job === undefined) return err(jobNotFound());
        const parcel = parcelOfJob(job);
        const current = await routes.findByDelivery(market, deliveryId.value);
        if (current !== undefined && current.id === targetId) {
          const same = viewer(this.deps, context)(current);
          return ok({ from: same, to: same });
        }
        let target: DispatchRoute | undefined;
        if (targetId !== null) {
          target = await routes.findById(market, targetId);
          if (target === undefined) return err(routeNotFound());
        }
        // The old route lets go first: a delivery is on one route at most.
        let from: DispatchRoute | null = null;
        if (current !== undefined) {
          from = removeStop(current, deliveryId.value, now, settings);
          await routes.update(market, from);
          await auditLockedByHand(this.deps, context, current, from);
        }
        if (target === undefined) {
          await jobs.update(market, releaseHold(job, now));
          return ok({ from: from === null ? null : viewer(this.deps, context)(from), to: null });
        }
        const to = addStop(target, parcel, now, settings);
        await routes.update(market, to);
        await auditLockedByHand(this.deps, context, target, to);
        await jobs.update(market, holdForRoute(job, to.id));
        const see = viewer(this.deps, context);
        return ok({ from: from === null ? null : see(from), to: see(to) });
      }),
    );
  }
}

export interface AssignRouteCourierInput {
  readonly routeId: string;
  readonly courierId: string;
  readonly vehicle: VehicleType;
}

/**
 * Names the route's courier (pre-assigning an employee, handoff 65) and the vehicle they drive,
 * which must carry every delivery on it at once. The courier must be an active courier account
 * of the Market. Before the cut-off only; audited. Rule `permissions [dispatch.route.plan]`,
 * admins only.
 */
export class AssignRouteCourier extends UseCase<
  AssignRouteCourierInput,
  RouteView,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.assign-route-courier',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AssignRouteCourierInput,
  ): Promise<Result<RouteView, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const routeId = parseId<'DispatchRoute'>(input.routeId);
    if (!routeId.ok) return err(routeNotFound());
    const courierId = parseId<'Courier'>(input.courierId);
    if (!courierId.ok) return err(courierNotActive);
    const { routes, couriers, audit, unitOfWork, clock } = this.deps;
    const active = await couriers.isActive(context, courierId.value);
    if (active === undefined) return err(accessDenied());
    if (!active) return err(courierNotActive);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const route = await routes.findById(market, routeId.value);
        if (route === undefined) return err(routeNotFound());
        const next = assignRouteCourier(
          route,
          courierId.value,
          input.vehicle,
          clock.now(),
          settings,
        );
        await routes.update(market, next);
        await audit.record(
          context,
          routeCourierAssignedAudit.entry(route.id, {
            before: { courierId: (route.courierId as Id | undefined) ?? null },
            after: { courierId: courierId.value, vehicle: input.vehicle },
          }),
        );
        await auditLockedByHand(this.deps, context, route, next);
        return ok(viewer(this.deps, context)(next));
      }),
    );
  }
}

export interface RouteIdInput {
  readonly routeId: string;
}

/**
 * Hands a planned route to its courier now: every delivery on it is assigned to them and the
 * courier app shows the route. Audited. Rule `permissions [dispatch.route.plan]`, admins only.
 */
export class ReleaseRoute extends UseCase<RouteIdInput, RouteView, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.release-route',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RouteIdInput,
  ): Promise<Result<RouteView, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const routeId = parseId<'DispatchRoute'>(input.routeId);
    if (!routeId.ok) return err(routeNotFound());
    const { market } = context;
    const checked = await activeCourierOf(context, routeId.value, this.deps);
    if (checked === null) return err(courierNotActive);
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const route = await this.deps.routes.findById(market, routeId.value);
        if (route === undefined) return err(routeNotFound());
        // The courier changed since the check: never hand the route to one not checked.
        if (checked !== undefined && route.courierId !== checked.courierId) {
          return err(courierNotActive);
        }
        const released = await releaseInUnit(context, route, this.deps, this.deps.clock.now());
        return released.ok ? ok(viewer(this.deps, context)(released.value)) : released;
      }),
    );
  }
}

/**
 * Deletes a planned route before the cut-off: its deliveries go back to unplanned and wait for
 * their own opening. Audited. Rule `permissions [dispatch.route.plan]`, admins only.
 */
export class DeleteRoute extends UseCase<
  RouteIdInput,
  { readonly deleted: true },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.delete-route',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RouteIdInput,
  ): Promise<Result<{ readonly deleted: true }, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const routeId = parseId<'DispatchRoute'>(input.routeId);
    if (!routeId.ok) return err(routeNotFound());
    const { market } = context;
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const route = await this.deps.routes.findById(market, routeId.value);
        if (route === undefined) return err(routeNotFound());
        const now = this.deps.clock.now();
        assertDeletable(route, now);
        await dissolveInUnit(context, route, this.deps, now);
        return ok({ deleted: true as const });
      }),
    );
  }
}

export interface SetRouteLockInput {
  readonly routeId: string;
  readonly locked: boolean;
}

/**
 * Locks a planned route from auto-plan, or unlocks it (package 81): a locked route and its
 * deliveries are left as they are when the window is auto-planned again. Before the cut-off only;
 * a change is audited, setting the state it already has changes nothing. Rule `permissions
 * [dispatch.route.plan]`, admins only.
 */
export class SetRouteLock extends UseCase<SetRouteLockInput, RouteView, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.set-route-lock',
    rule: { kind: 'permissions', allOf: [ROUTE_PLAN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetRouteLockInput,
  ): Promise<Result<RouteView, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const routeId = parseId<'DispatchRoute'>(input.routeId);
    if (!routeId.ok) return err(routeNotFound());
    const { market } = context;
    const { routes, audit, unitOfWork, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const route = await routes.findById(market, routeId.value);
        if (route === undefined) return err(routeNotFound());
        const next = setRouteLock(route, input.locked, clock.now());
        if (next !== route) {
          await routes.update(market, next);
          await audit.record(
            context,
            routeLockChangedAudit.entry(route.id, {
              before: { locked: route.locked },
              after: { locked: next.locked, cause: 'explicit' },
            }),
          );
        }
        return ok(viewer(this.deps, context)(next));
      }),
    );
  }
}

/** What {@link ViewRouteLine} reads with. */
export interface RouteLineDependencies {
  readonly routes: RouteRepository;
  readonly lines: MapLines;
  readonly unitOfWork: UnitOfWork;
}

/**
 * The line of a route on the planner's map (package 81): through its stops in visiting order,
 * along the roads (self-hosted OSRM) for a car-like vehicle when the Market's `roadLines` is on,
 * else straight; `source` says which. Drop-offs are the planner's coarse points. Rule
 * `permissions [dispatch.route.view]`, admins only.
 */
export class ViewRouteLine extends UseCase<RouteIdInput, MapLine, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-route-line',
    rule: { kind: 'permissions', allOf: [ROUTE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RouteLineDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RouteIdInput,
  ): Promise<Result<MapLine, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const routeId = parseId<'DispatchRoute'>(input.routeId);
    if (!routeId.ok) return err(routeNotFound());
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.routes.findById(market, routeId.value)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const route = read.value;
    if (route === undefined) return err(routeNotFound());
    return ok(await this.deps.lines.lineThrough(market, routePoints(route), route.vehicle));
  }
}

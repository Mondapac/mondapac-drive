import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { Logger } from '@nestjs/common';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { ROUTE_OWN } from '../../contracts/permissions';
import { DispatchDomainError } from '../../domain/errors';
import { followStop, parcelsOf, reportOf, visitDone, type DispatchRoute } from '../../domain/route';
import { estimateRoute, type Visit } from '../../domain/route-planning';
import { courierOf, isSystem } from '../callers';
import { accessDenied, refusingBrokenRules, type DispatchFailure } from '../failure';
import {
  activeCourierOf,
  dissolveInUnit,
  releaseInUnit,
  type PlannerDependencies,
} from '../route-planning';

export interface FollowRouteStopInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: Id<'Delivery'>;
  readonly deliveryVersion: number;
  /** The delivery's status after and before the change, as events carry it. */
  readonly status: string;
  readonly previousStatus: string;
  readonly courierId: string | null;
}

/**
 * Keeps a route in step with its deliveries (`delivery.status-changed` and `delivery.cancelled`
 * subscribers): a delivery that left the plan is dropped from it, the route courier's pickup
 * starts the route and its drop-offs finish it. Events come at least once and in no order: one
 * at or below the version a stop followed changes nothing. Rule `system`.
 */
export class FollowRouteStop extends UseCase<
  FollowRouteStopInput,
  DispatchRoute | null,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.follow-route-stop',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PlannerDependencies, 'routes' | 'unitOfWork' | 'clock'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: FollowRouteStopInput,
  ): Promise<Result<DispatchRoute | null, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { market } = context;
    const { routes, unitOfWork, clock } = this.deps;
    const followed = await unitOfWork.runOnce(market, input.delivery, () =>
      refusingBrokenRules<DispatchRoute | null>(async () => {
        const route = await routes.findByDelivery(market, input.deliveryId);
        if (route === undefined) return ok(null);
        const next = followStop(
          route,
          input.deliveryId,
          input.deliveryVersion,
          reportOf(route, input),
          clock.now(),
        );
        if (next !== route) await routes.update(market, next);
        return ok(next);
      }),
    );
    if (!followed.ok) return followed;
    return ok(followed.value.handled ? followed.value.value : null);
  }
}

/** The most planned routes one cut-off sweep settles. */
export const CUT_OFF_BATCH = 20;

export interface CutOffOutcome {
  readonly released: number;
  readonly dissolved: number;
}

/**
 * The cut-off (handoff 65, owner's card 2026-12-13): a planned route still planned when its
 * window's cut-off passes is released when it has a courier and deliveries; otherwise, or when
 * release is refused (a delivery changed meanwhile), it is dissolved and its deliveries go back
 * to offering as usual. Each route in its own unit. Rule `system`, from the scheduler.
 */
export class SettleCutOffRoutes extends UseCase<
  Record<string, never>,
  CutOffOutcome,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.settle-cut-off-routes',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SettleCutOffRoutes');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlannerDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<CutOffOutcome, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { market } = context;
    const { routes, unitOfWork, clock } = this.deps;
    const due = await unitOfWork.run(
      market,
      async () => ok(await routes.findPlannedPastCutOff(market, clock.now(), CUT_OFF_BATCH)),
      { readOnly: true },
    );
    if (!due.ok) return due;
    let released = 0;
    let dissolved = 0;
    for (const routeId of due.value) {
      // The courier is checked again first: one disabled since being named gets nothing, and
      // the route is dissolved instead (Hassan, package 65).
      const checked = await activeCourierOf(context, routeId, this.deps);
      if (checked === null) {
        this.#logger.warn({
          msg: 'dispatch.route.courier-inactive-at-cut-off',
          routeId,
          marketId: market.marketId,
        });
      }
      const settled = await unitOfWork.run(market, async () => {
        const route = await routes.findById(market, routeId);
        if (route === undefined || route.status !== 'PLANNED') return ok('skipped' as const);
        const now = clock.now();
        if (
          checked !== null &&
          checked !== undefined &&
          route.courierId === checked.courierId &&
          route.stops.length > 0
        ) {
          try {
            await releaseInUnit(context, route, this.deps, now);
            return ok('released' as const);
          } catch (error) {
            if (!(error instanceof DispatchDomainError)) throw error;
            // A refused release rolls this unit back; the route is dissolved in the next one.
            return err(error.code);
          }
        }
        await dissolveInUnit(context, route, this.deps, now);
        return ok('dissolved' as const);
      });
      if (settled.ok) {
        if (settled.value === 'released') released += 1;
        if (settled.value === 'dissolved') dissolved += 1;
        continue;
      }
      this.#logger.warn({
        msg: 'dispatch.route.release-refused-at-cut-off',
        code: settled.error,
        routeId,
        marketId: market.marketId,
      });
      const fallback = await unitOfWork.run(market, async () => {
        const route = await routes.findById(market, routeId);
        if (route === undefined || route.status !== 'PLANNED') return ok(false);
        await dissolveInUnit(context, route, this.deps, clock.now());
        return ok(true);
      });
      if (fallback.ok && fallback.value) dissolved += 1;
    }
    return ok({ released, dissolved });
  }
}

/** One visit of the courier's route, as the courier app shows it: no address, no point. */
export interface CourierRouteVisit extends Visit {
  readonly at: string;
  readonly done: boolean;
}

export interface CourierRoute {
  readonly id: Id<'DispatchRoute'>;
  readonly status: DispatchRoute['status'];
  readonly window: { readonly start: string; readonly end: string };
  readonly vehicle: DispatchRoute['vehicle'];
  readonly deliveries: number;
  readonly visits: readonly CourierRouteVisit[];
}

/**
 * The signed-in courier's current route (handoff 65): the earliest released or started one, its
 * visits in order with the estimated time and whether each is done. No address or point: the app
 * opens each delivery's job for those. Null without one. Rule `permissions
 * [dispatch.route.own]`, couriers only.
 */
export class ViewMyRoute extends UseCase<
  Record<string, never>,
  CourierRoute | null,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-my-route',
    rule: { kind: 'permissions', allOf: [ROUTE_OWN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PlannerDependencies, 'routes' | 'settings' | 'unitOfWork'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CourierRoute | null, DispatchFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(accessDenied());
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.routes.findActiveFor(market, courierId)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const route = read.value[0];
    if (route === undefined) return ok(null);
    const settings = this.deps.settings.get(market.marketId);
    const estimate = estimateRoute(parcelsOf(route), route.visits, route.window.start, settings);
    const states = new Map(route.stops.map((stop) => [stop.deliveryId as string, stop]));
    return ok({
      id: route.id,
      status: route.status,
      window: { start: route.window.start.toString(), end: route.window.end.toString() },
      vehicle: route.vehicle,
      deliveries: route.stops.length,
      visits: estimate.visits.map((visit) => ({
        deliveryId: visit.deliveryId,
        kind: visit.kind,
        at: visit.at.toString(),
        done: visitDone(states.get(visit.deliveryId)!, visit.kind),
      })),
    });
  }
}

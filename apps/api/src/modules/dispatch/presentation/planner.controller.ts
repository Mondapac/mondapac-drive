import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AssignRouteCourier,
  AutoPlanWindow,
  CreateRoute,
  DeleteRoute,
  MoveStop,
  ReleaseRoute,
  ViewPlannerDay,
  viewOf,
  type PlannerDay,
  type RouteView,
} from '../application/use-cases/planner.use-cases';
import { ViewMyRoute } from '../application/use-cases/route-lifecycle.use-cases';
import type { DispatchRoute } from '../domain/route';
import type { PlanParcel } from '../domain/route-planning';
import { answer, parsed } from './dispatch-http';
import {
  autoPlanBody,
  createRouteBody,
  emptyBody,
  moveStopBody,
  plannerDayQuery,
  routeCourierBody,
} from './dispatch.schemas';
import { PLANNER_SETTINGS, type PlannerSettingsProvider } from '../application/planner-ports';

/** Four decimals, about 11 m: the most precision the panel gets for any point. */
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;
const point = (p: { lat: number; lng: number }) => ({ lat: round4(p.lat), lng: round4(p.lng) });

const parcelBody = (parcel: PlanParcel) => ({
  deliveryId: parcel.deliveryId,
  serviceArea: parcel.serviceAreaCode,
  pickup: point(parcel.pickup),
  dropoff: point(parcel.dropoff),
  minimumVehicle: parcel.minimumVehicle,
  weightGrams: parcel.weightGrams,
  volumeLitres: parcel.volumeLitres,
  temperature: parcel.temperature,
  window: { start: parcel.window.start.toString(), end: parcel.window.end.toString() },
});

const routeBody = (view: RouteView) => {
  const { route, estimate, load, pastCutOff } = view;
  return {
    id: route.id,
    serviceArea: route.serviceAreaCode,
    date: route.date.toString(),
    windowIndex: route.window.index,
    vehicle: route.vehicle,
    courierId: route.courierId ?? null,
    status: route.status,
    pastCutOff,
    releasedAt: route.releasedAt?.toString() ?? null,
    stops: route.stops.map((stop) => ({
      deliveryId: stop.deliveryId,
      state: stop.state,
      pickup: point(stop.pickup),
      dropoff: stop.dropoff === null ? null : point(stop.dropoff),
      minimumVehicle: stop.minimumVehicle,
      weightGrams: stop.weightGrams,
      volumeLitres: stop.volumeLitres,
      temperature: stop.temperature,
      window: { start: stop.window.start.toString(), end: stop.window.end.toString() },
    })),
    visits: estimate.visits.map((visit) => ({
      deliveryId: visit.deliveryId,
      kind: visit.kind,
      at: visit.at.toString(),
    })),
    distanceMetres: estimate.distanceMetres,
    minutes: estimate.minutes,
    lateDeliveryIds: estimate.lateDeliveryIds,
    load,
  };
};

const dayBody = (day: PlannerDay) => ({
  date: day.date.toString(),
  timeZone: day.timeZone,
  serviceAreas: day.serviceAreas,
  rules: day.rules,
  windows: day.windows.map((window) => ({
    index: window.index,
    start: window.start.toString(),
    end: window.end.toString(),
    cutOffAt: window.cutOffAt.toString(),
    pastCutOff: window.pastCutOff,
    unplanned: window.unplanned.map(parcelBody),
    routes: window.routes.map(routeBody),
  })),
  outsideWindows: day.outsideWindows.map(parcelBody),
  truncated: day.truncated,
});

/**
 * The scheduled-delivery planner for dispatchers (the admin session cookie; handoff 65): the
 * day's windows with unplanned deliveries and routes, auto-plan, moving a delivery between
 * routes, naming a route's courier, releasing and deleting a route.
 */
@ApiTags('dispatch')
@RoutePopulation('admin')
@Controller('dispatch/admin/planner')
export class PlannerController {
  constructor(
    private readonly viewDay: ViewPlannerDay,
    private readonly autoPlanWindow: AutoPlanWindow,
    private readonly createRoute: CreateRoute,
    private readonly moveStop: MoveStop,
    private readonly assignCourier: AssignRouteCourier,
    private readonly releaseRoute: ReleaseRoute,
    private readonly deleteRoute: DeleteRoute,
    @Inject(PLANNER_SETTINGS) private readonly settings: PlannerSettingsProvider,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private routeOut(context: CallContext, route: DispatchRoute) {
    const settings = this.settings.get(context.market.marketId);
    return routeBody(viewOf(route, settings, this.clock.now()));
  }

  @Get('day')
  @ReadsSession()
  @ApiOperation({
    summary: 'One local day of the planner: windows, unplanned deliveries and routes',
    description:
      "`date` is the Market's local day (YYYY-MM-DD); `serviceArea` narrows it to one area. " +
      'Each window has its cut-off, its unplanned scheduled deliveries (at most 400 in the day, ' +
      '`truncated` past that) and its routes with visit order, estimated times, load and late ' +
      'deliveries. Points have 4 decimals at most; never an address.',
  })
  async day(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => plannerDayQuery.parse(query));
    return dayBody(answer(await this.viewDay.execute(context, input)));
  }

  @Post('auto-plan')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Plan a window's unplanned deliveries of one area into routes",
    description: '409 `route.past-cut-off` after the cut-off. `unplaced`: no vehicle carries them.',
  })
  async autoPlan(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => autoPlanBody.parse(body));
    const result = answer(await this.autoPlanWindow.execute(context, input));
    return {
      routes: result.routes.map((route) => this.routeOut(context, route)),
      unplaced: result.unplaced,
    };
  }

  @Post('routes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'A new empty planned route of one window, area and vehicle' })
  async create(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => createRouteBody.parse(body));
    return this.routeOut(context, answer(await this.createRoute.execute(context, input)));
  }

  @Post('move')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Put a scheduled delivery on a planned route, or take it off (`routeId: null`)',
    description:
      'Both routes reorder their visits. 422 `route.over-capacity`, `route.full`, ' +
      '`route.wrong-window`, `route.wrong-area`, `route.not-plannable`; 409 `route.past-cut-off`.',
  })
  async move(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => moveStopBody.parse(body));
    const result = answer(await this.moveStop.execute(context, input));
    return {
      from: result.from === null ? null : this.routeOut(context, result.from),
      to: result.to === null ? null : this.routeOut(context, result.to),
    };
  }

  @Post('routes/:routeId/courier')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Name the route's courier and vehicle (audited)" })
  async courier(
    @Call() context: CallContext,
    @Param('routeId') routeId: string,
    @Body() body: unknown,
  ) {
    const input = parsed(() => routeCourierBody.parse(body));
    return this.routeOut(
      context,
      answer(await this.assignCourier.execute(context, { routeId, ...input })),
    );
  }

  @Post('routes/:routeId/release')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Hand the route to its courier: every delivery is assigned to them (audited)',
  })
  async release(
    @Call() context: CallContext,
    @Param('routeId') routeId: string,
    @Body() body: unknown,
  ) {
    parsed(() => emptyBody.parse(body));
    return this.routeOut(context, answer(await this.releaseRoute.execute(context, { routeId })));
  }

  @Post('routes/:routeId/delete')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Delete a planned route; its deliveries go back to unplanned (audited)',
  })
  async remove(
    @Call() context: CallContext,
    @Param('routeId') routeId: string,
    @Body() body: unknown,
  ) {
    parsed(() => emptyBody.parse(body));
    return answer(await this.deleteRoute.execute(context, { routeId }));
  }
}

/** The courier's own route in the courier app (bearer session; handoff 65). */
@ApiTags('dispatch')
@RoutePopulation('courier')
@Controller('dispatch/courier/route')
export class CourierRouteController {
  constructor(private readonly viewMine: ViewMyRoute) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: "The courier's current route: visits in order, estimated times, done or not",
    description: '`{ route: null }` without a released route. No address or point.',
  })
  async mine(@Call() context: CallContext) {
    return { route: answer(await this.viewMine.execute(context, {})) };
  }
}

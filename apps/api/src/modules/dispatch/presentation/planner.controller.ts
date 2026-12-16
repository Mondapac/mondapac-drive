import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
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
  SetRouteLock,
  ViewPlannerDay,
  ViewRouteLine,
  type PlannerDay,
  type RouteView,
} from '../application/use-cases/planner.use-case';
import { ViewMyRoute } from '../application/use-cases/route-lifecycle.use-case';
import type { PlanParcel } from '../domain/route-planning';
import { answer, parsed } from './dispatch-http';
import {
  autoPlanBody,
  createRouteBody,
  emptyBody,
  moveStopBody,
  plannerDayQuery,
  routeCourierBody,
  routeLockBody,
} from './dispatch.schemas';

/**
 * At most four decimals for any point the panel gets. The drop-off is already the Market's coarse
 * offer point (`offerPointDecimals`, 3 in AU), so this cap only bounds pickups and future fields.
 */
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
    locked: route.locked,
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
    // Handoff 83: `road` (self-hosted OSRM matrix) or `straight`; in shadow, the road estimate.
    estimateSource: estimate.source,
    shadow: view.shadow,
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
    private readonly setLock: SetRouteLock,
    private readonly viewLine: ViewRouteLine,
  ) {}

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
    description:
      'Re-plans the window: unlocked planned routes of the area are dissolved and planned again ' +
      'with the unplanned deliveries; locked routes stay as they are (`kept` counts them). ' +
      '409 `route.past-cut-off` after the cut-off. `unplaced`: no vehicle carries them.',
  })
  async autoPlan(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => autoPlanBody.parse(body));
    const result = answer(await this.autoPlanWindow.execute(context, input));
    return {
      routes: result.routes.map(routeBody),
      unplaced: result.unplaced,
      kept: result.kept,
    };
  }

  @Post('routes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'A new empty planned route of one window, area and vehicle' })
  async create(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => createRouteBody.parse(body));
    return routeBody(answer(await this.createRoute.execute(context, input)));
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
      from: result.from === null ? null : routeBody(result.from),
      to: result.to === null ? null : routeBody(result.to),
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
    return routeBody(answer(await this.assignCourier.execute(context, { routeId, ...input })));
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
    return routeBody(answer(await this.releaseRoute.execute(context, { routeId })));
  }

  @Post('routes/:routeId/lock')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Lock a planned route from auto-plan, or unlock it (audited)',
    description:
      'Body `{ locked }`. A locked route and its deliveries are left as they are by auto-plan. ' +
      '409 `route.not-planned`, `route.past-cut-off`.',
  })
  async lock(
    @Call() context: CallContext,
    @Param('routeId') routeId: string,
    @Body() body: unknown,
  ) {
    const { locked } = parsed(() => routeLockBody.parse(body));
    return routeBody(answer(await this.setLock.execute(context, { routeId, locked })));
  }

  @Get('routes/:routeId/line')
  @ReadsSession()
  @ApiOperation({
    summary: "The route's line on the map: its stops in visiting order, along the roads",
    description:
      '`source` is `road` (self-hosted OSRM, car-like vehicles, when the Market draws road ' +
      'lines) or `straight` (the stops joined by straight lines: off, unavailable, a bicycle). ' +
      '`points` have 4 decimals at most.',
  })
  async line(@Call() context: CallContext, @Param('routeId') routeId: string) {
    const line = answer(await this.viewLine.execute(context, { routeId }));
    return { source: line.source, points: line.points.map(point) };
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

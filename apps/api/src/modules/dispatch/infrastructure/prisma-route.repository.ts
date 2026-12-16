import { geoPoint, Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { PlannerReads, RouteRepository } from '../application/planner-ports';
import type { Temperature, VehicleType } from '../domain/courier';
import type { DispatchRoute, RouteStatus, RouteStop, StopState } from '../domain/route';
import type { PlanParcel, Visit } from '../domain/route-planning';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
/** A local day as the DATE column holds it: midnight UTC of that calendar date. */
const toDay = (date: Temporal.PlainDate): Date => new Date(`${date.toString()}T00:00:00.000Z`);
const fromDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

const SELECT_ROUTE = {
  id: true,
  serviceAreaCode: true,
  date: true,
  windowIndex: true,
  windowStart: true,
  windowEnd: true,
  cutOffAt: true,
  vehicle: true,
  courierId: true,
  status: true,
  locked: true,
  createdAt: true,
  releasedAt: true,
  startedAt: true,
  doneAt: true,
  version: true,
} as const;

const SELECT_STOP = {
  routeId: true,
  deliveryId: true,
  pickupLat: true,
  pickupLng: true,
  dropoffLat: true,
  dropoffLng: true,
  minimumVehicle: true,
  weightGrams: true,
  volumeLitres: true,
  temperature: true,
  windowStart: true,
  windowEnd: true,
  state: true,
  deliveryVersion: true,
  pickupSeq: true,
  dropoffSeq: true,
} as const;

interface RouteRow {
  readonly id: string;
  readonly serviceAreaCode: string;
  readonly date: Date;
  readonly windowIndex: number;
  readonly windowStart: Date;
  readonly windowEnd: Date;
  readonly cutOffAt: Date;
  readonly vehicle: string;
  readonly courierId: string | null;
  readonly status: string;
  readonly locked: boolean;
  readonly createdAt: Date;
  readonly releasedAt: Date | null;
  readonly startedAt: Date | null;
  readonly doneAt: Date | null;
  readonly version: number;
}

interface StopRow {
  readonly routeId: string;
  readonly deliveryId: string;
  readonly pickupLat: number;
  readonly pickupLng: number;
  readonly dropoffLat: number | null;
  readonly dropoffLng: number | null;
  readonly minimumVehicle: string;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: string;
  readonly windowStart: Date;
  readonly windowEnd: Date;
  readonly state: string;
  readonly deliveryVersion: number;
  readonly pickupSeq: number;
  readonly dropoffSeq: number;
}

function readStop(row: StopRow, serviceAreaCode: string): RouteStop {
  return {
    deliveryId: row.deliveryId as Id<'Delivery'>,
    serviceAreaCode,
    pickup: geoPoint(row.pickupLat, row.pickupLng),
    dropoff:
      row.dropoffLat === null || row.dropoffLng === null
        ? null
        : geoPoint(row.dropoffLat, row.dropoffLng),
    minimumVehicle: row.minimumVehicle as VehicleType,
    weightGrams: row.weightGrams,
    volumeLitres: row.volumeLitres,
    temperature: row.temperature as Temperature,
    window: { start: toInstant(row.windowStart), end: toInstant(row.windowEnd) },
    state: row.state as StopState,
    deliveryVersion: row.deliveryVersion,
  };
}

function readRoute(
  row: RouteRow,
  stopRows: readonly StopRow[],
  market: MarketContext,
): DispatchRoute {
  const visits = stopRows
    .flatMap((stop) => [
      { seq: stop.pickupSeq, visit: { deliveryId: stop.deliveryId, kind: 'pickup' } },
      { seq: stop.dropoffSeq, visit: { deliveryId: stop.deliveryId, kind: 'dropoff' } },
    ])
    .sort((a, b) => a.seq - b.seq)
    .map(({ visit }) => visit as Visit);
  return {
    id: row.id as Id<'DispatchRoute'>,
    marketId: market.marketId,
    serviceAreaCode: row.serviceAreaCode,
    date: fromDay(row.date),
    window: {
      index: row.windowIndex,
      start: toInstant(row.windowStart),
      end: toInstant(row.windowEnd),
      cutOffAt: toInstant(row.cutOffAt),
    },
    vehicle: row.vehicle as VehicleType,
    ...(row.courierId === null ? {} : { courierId: row.courierId as Id<'Courier'> }),
    status: row.status as RouteStatus,
    locked: row.locked,
    stops: stopRows.map((stop) => readStop(stop, row.serviceAreaCode)),
    visits,
    createdAt: toInstant(row.createdAt),
    ...(row.releasedAt === null ? {} : { releasedAt: toInstant(row.releasedAt) }),
    ...(row.startedAt === null ? {} : { startedAt: toInstant(row.startedAt) }),
    ...(row.doneAt === null ? {} : { doneAt: toInstant(row.doneAt) }),
    version: row.version,
  };
}

function changingColumns(route: DispatchRoute) {
  return {
    vehicle: route.vehicle,
    courierId: route.courierId ?? null,
    status: route.status,
    locked: route.locked,
    releasedAt: route.releasedAt === undefined ? null : toDate(route.releasedAt),
    startedAt: route.startedAt === undefined ? null : toDate(route.startedAt),
    doneAt: route.doneAt === undefined ? null : toDate(route.doneAt),
    version: route.version,
  };
}

/** Each stop's 1-based places in the visit order. */
function sequences(route: DispatchRoute): Map<string, { pickupSeq: number; dropoffSeq: number }> {
  const places = new Map<string, { pickupSeq: number; dropoffSeq: number }>();
  route.visits.forEach((visit, index) => {
    const known = places.get(visit.deliveryId) ?? { pickupSeq: 0, dropoffSeq: 0 };
    places.set(visit.deliveryId, {
      ...known,
      ...(visit.kind === 'pickup' ? { pickupSeq: index + 1 } : { dropoffSeq: index + 1 }),
    });
  });
  return places;
}

/**
 * {@link RouteRepository} on `dispatch.routes` and `dispatch.route_stops`, through the open
 * unit's guarded client (every `where` and row pins the Market and tenant). A route and its
 * stops are written by separate statements; an update replaces the stops that changed.
 */
export class PrismaRouteRepository implements RouteRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(market: MarketContext, id: Id<'DispatchRoute'>) {
    const row = await this.prisma.tx(market).dispatchRoute.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: SELECT_ROUTE,
    });
    return row === null ? undefined : (await this.withStops(market, [row]))[0];
  }

  async findByDelivery(market: MarketContext, deliveryId: Id<'Delivery'>) {
    const stop = await this.prisma.tx(market).dispatchRouteStop.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      select: { routeId: true },
    });
    return stop === null ? undefined : this.findById(market, stop.routeId as Id<'DispatchRoute'>);
  }

  async findOnDate(
    market: MarketContext,
    date: Temporal.PlainDate,
    serviceAreaCode: string | undefined,
  ) {
    const rows = await this.prisma.tx(market).dispatchRoute.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        date: toDay(date),
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      orderBy: [{ windowIndex: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      select: SELECT_ROUTE,
    });
    return this.withStops(market, rows);
  }

  async findActiveFor(market: MarketContext, courierId: Id<'Courier'>) {
    const rows = await this.prisma.tx(market).dispatchRoute.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        status: { in: ['RELEASED', 'IN_PROGRESS'] },
      },
      orderBy: [{ windowStart: 'asc' }, { id: 'asc' }],
      take: 10,
      select: SELECT_ROUTE,
    });
    return this.withStops(market, rows);
  }

  async findPlannedPastCutOff(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).dispatchRoute.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: 'PLANNED',
        cutOffAt: { lte: toDate(now) },
      },
      orderBy: [{ cutOffAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'DispatchRoute'>);
  }

  async insert(market: MarketContext, route: DispatchRoute): Promise<void> {
    await this.prisma.tx(market).dispatchRoute.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: route.id,
          serviceAreaCode: route.serviceAreaCode,
          date: toDay(route.date),
          windowIndex: route.window.index,
          windowStart: toDate(route.window.start),
          windowEnd: toDate(route.window.end),
          cutOffAt: toDate(route.window.cutOffAt),
          createdAt: toDate(route.createdAt),
          ...changingColumns(route),
        },
      ],
    });
    await this.saveStops(market, route);
  }

  async update(market: MarketContext, route: DispatchRoute): Promise<void> {
    const updated = await this.prisma.tx(market).dispatchRoute.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: route.id,
        version: route.version - 1,
      },
      data: changingColumns(route),
    });
    if (updated.count !== 1) throw new StaleAggregateError('dispatch-route', route.id);
    await this.saveStops(market, route);
  }

  async delete(market: MarketContext, route: DispatchRoute): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.dispatchRouteStop.deleteMany({ where: { ...scope, routeId: route.id } });
    const deleted = await tx.dispatchRoute.deleteMany({
      where: { ...scope, id: route.id, version: route.version, status: 'PLANNED' },
    });
    if (deleted.count !== 1) throw new StaleAggregateError('dispatch-route', route.id);
  }

  /** Deletes the stops no longer on the route, inserts the new ones and updates the rest. */
  private async saveStops(market: MarketContext, route: DispatchRoute): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const stored = await tx.dispatchRouteStop.findMany({
      where: { ...scope, routeId: route.id },
      select: SELECT_STOP,
    });
    const keep = new Set<string>(route.stops.map((stop) => stop.deliveryId));
    const gone = stored.filter((row) => !keep.has(row.deliveryId)).map((row) => row.deliveryId);
    if (gone.length > 0) {
      await tx.dispatchRouteStop.deleteMany({
        where: { ...scope, routeId: route.id, deliveryId: { in: gone } },
      });
    }
    const places = sequences(route);
    const known = new Map(stored.map((row) => [row.deliveryId, row]));
    const added = route.stops.filter((stop) => !known.has(stop.deliveryId));
    if (added.length > 0) {
      await tx.dispatchRouteStop.createMany({
        data: added.map((stop) => ({
          ...scope,
          routeId: route.id,
          deliveryId: stop.deliveryId,
          pickupLat: stop.pickup.lat,
          pickupLng: stop.pickup.lng,
          dropoffLat: stop.dropoff?.lat ?? null,
          dropoffLng: stop.dropoff?.lng ?? null,
          minimumVehicle: stop.minimumVehicle,
          weightGrams: stop.weightGrams,
          volumeLitres: stop.volumeLitres,
          temperature: stop.temperature,
          windowStart: toDate(stop.window.start),
          windowEnd: toDate(stop.window.end),
          state: stop.state,
          deliveryVersion: stop.deliveryVersion,
          ...places.get(stop.deliveryId)!,
        })),
      });
    }
    for (const stop of route.stops) {
      const before = known.get(stop.deliveryId);
      if (before === undefined) continue;
      const place = places.get(stop.deliveryId)!;
      const after = {
        dropoffLat: stop.dropoff?.lat ?? null,
        dropoffLng: stop.dropoff?.lng ?? null,
        state: stop.state,
        deliveryVersion: stop.deliveryVersion,
        pickupSeq: place.pickupSeq,
        dropoffSeq: place.dropoffSeq,
      };
      const same = (Object.keys(after) as (keyof typeof after)[]).every(
        (key) => before[key] === after[key],
      );
      if (same) continue;
      await tx.dispatchRouteStop.updateMany({
        where: { ...scope, routeId: route.id, deliveryId: stop.deliveryId },
        data: after,
      });
    }
  }

  private async withStops(
    market: MarketContext,
    rows: readonly RouteRow[],
  ): Promise<DispatchRoute[]> {
    if (rows.length === 0) return [];
    const stops = await this.prisma.tx(market).dispatchRouteStop.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        routeId: { in: rows.map((row) => row.id) },
      },
      orderBy: [{ pickupSeq: 'asc' }],
      select: SELECT_STOP,
    });
    const byRoute = new Map<string, StopRow[]>();
    for (const stop of stops) {
      byRoute.set(stop.routeId, [...(byRoute.get(stop.routeId) ?? []), stop]);
    }
    return rows.map((row) => readRoute(row, byRoute.get(row.id) ?? [], market));
  }
}

/**
 * {@link PlannerReads} on `dispatch.jobs`: waiting jobs that hold the planner's facts and are on
 * no route, in one statement.
 */
export class PrismaPlannerReads implements PlannerReads {
  constructor(private readonly prisma: PrismaService) {}

  async unplanned(
    market: MarketContext,
    range: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    serviceAreaCode: string | undefined,
    limit: number,
  ): Promise<PlanParcel[]> {
    const rows = await this.prisma.tx(market).dispatchJob.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: 'WAITING',
        routeId: null,
        windowStart: { gte: toDate(range.from), lt: toDate(range.to) },
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      orderBy: [{ windowStart: 'asc' }, { deliveryId: 'asc' }],
      take: limit,
      select: {
        deliveryId: true,
        serviceAreaCode: true,
        pickupLat: true,
        pickupLng: true,
        planDropoffLat: true,
        planDropoffLng: true,
        minimumVehicle: true,
        weightGrams: true,
        volumeLitres: true,
        temperature: true,
        windowStart: true,
        windowEnd: true,
      },
    });
    const parcels: PlanParcel[] = [];
    for (const row of rows) {
      if (
        row.windowStart === null ||
        row.windowEnd === null ||
        row.planDropoffLat === null ||
        row.planDropoffLng === null
      ) {
        continue;
      }
      parcels.push({
        deliveryId: row.deliveryId as Id<'Delivery'>,
        serviceAreaCode: row.serviceAreaCode,
        pickup: geoPoint(row.pickupLat, row.pickupLng),
        dropoff: geoPoint(row.planDropoffLat, row.planDropoffLng),
        minimumVehicle: row.minimumVehicle as VehicleType,
        weightGrams: row.weightGrams,
        volumeLitres: row.volumeLitres,
        temperature: row.temperature as Temperature,
        window: { start: toInstant(row.windowStart), end: toInstant(row.windowEnd) },
      });
    }
    return parcels;
  }
}

import { Temporal, type GeoPoint, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import type { VehicleType } from './courier';
import { DispatchDomainError } from './errors';
import {
  carriesAll,
  orderVisits,
  smallestVehicleFor,
  type PlanParcel,
  type PlannerSettings,
  type PlannerWindow,
  type Visit,
} from './route-planning';

/**
 * A multi-drop route (handoff 65): one courier, one vehicle, the ordered visits of several
 * scheduled deliveries of one window and service area. PLANNED while a dispatcher shapes it
 * (its deliveries are held back from offering); RELEASED once its courier has every delivery;
 * IN_PROGRESS from the first pickup; DONE when every delivery is over. Changing the plan stops at
 * the window's cut-off; a planned route still there then is released (it has a courier) or
 * dissolved (its deliveries go back to offering).
 */
export const ROUTE_STATUSES = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'DONE'] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];

/** Where one delivery of a route is: still to collect, on board, or over. */
export const STOP_STATES = ['OPEN', 'COLLECTED', 'FINISHED'] as const;
export type StopState = (typeof STOP_STATES)[number];

export interface RouteStop extends Omit<PlanParcel, 'dropoff'> {
  /** Location data: null once the route is done (a finished route keeps no drop-off). */
  readonly dropoff: GeoPoint | null;
  readonly state: StopState;
  /** The delivery's aggregate version of the last delivery event the stop followed. */
  readonly deliveryVersion: number;
}

export interface DispatchRoute {
  readonly id: Id<'DispatchRoute'>;
  readonly marketId: MarketId;
  readonly serviceAreaCode: string;
  /** The Market's local day. */
  readonly date: Temporal.PlainDate;
  readonly window: PlannerWindow;
  readonly vehicle: VehicleType;
  /** The courier's identity account id; set before release. */
  readonly courierId?: Id<'Courier'>;
  readonly status: RouteStatus;
  /**
   * Kept out of auto-plan (package 81): a dispatcher locked it, or changed it by hand while the
   * Market's `lockManualEdits` is on. Auto-plan never changes or dissolves a locked route.
   */
  readonly locked: boolean;
  readonly stops: readonly RouteStop[];
  readonly visits: readonly Visit[];
  readonly createdAt: Temporal.Instant;
  readonly releasedAt?: Temporal.Instant;
  readonly startedAt?: Temporal.Instant;
  readonly doneAt?: Temporal.Instant;
  readonly version: number;
}

export interface NewRoute {
  readonly id: Id<'DispatchRoute'>;
  readonly marketId: MarketId;
  readonly serviceAreaCode: string;
  readonly date: Temporal.PlainDate;
  readonly window: PlannerWindow;
  /** The vehicle; absent, the smallest that carries the parcels. */
  readonly vehicle?: VehicleType;
  readonly parcels: readonly PlanParcel[];
  /** Locked from the start: a route a dispatcher made by hand. Absent is unlocked. */
  readonly locked?: boolean;
}

/** The planner settings the domain's manual edits read. */
type EditSettings = Pick<PlannerSettings, 'vehicles' | 'maxStopsPerRoute' | 'lockManualEdits'>;

const refuse = (code: string, message: string): never => {
  throw new DispatchDomainError(code, message);
};

export function isPastCutOff(route: Pick<DispatchRoute, 'window'>, now: Temporal.Instant): boolean {
  return Temporal.Instant.compare(now, route.window.cutOffAt) >= 0;
}

function assertChangeable(route: DispatchRoute, now: Temporal.Instant): void {
  if (route.status !== 'PLANNED') refuse('route.not-planned', `The route is ${route.status}`);
  if (isPastCutOff(route, now)) {
    refuse('route.past-cut-off', "The window's cut-off has passed: the plan is fixed");
  }
}

function assertBelongs(
  route: Pick<DispatchRoute, 'serviceAreaCode' | 'window'>,
  parcel: PlanParcel,
): void {
  if (parcel.serviceAreaCode !== route.serviceAreaCode) {
    refuse('route.wrong-area', 'The delivery is in another service area');
  }
  const start = parcel.window.start;
  if (
    Temporal.Instant.compare(start, route.window.start) < 0 ||
    Temporal.Instant.compare(start, route.window.end) >= 0
  ) {
    refuse('route.wrong-window', "The delivery's window starts outside the route's window");
  }
}

const stopOf = (parcel: PlanParcel): RouteStop => ({
  ...parcel,
  state: 'OPEN',
  deliveryVersion: 0,
});

const parcelOf = (stop: RouteStop): PlanParcel => {
  const { state, deliveryVersion, dropoff, ...rest } = stop;
  void state;
  void deliveryVersion;
  return { ...rest, dropoff: dropoff ?? stop.pickup };
};

/** The vehicle for these parcels: the given one when it carries them all, else refused. */
function vehicleFor(
  parcels: readonly PlanParcel[],
  settings: Pick<PlannerSettings, 'vehicles' | 'maxStopsPerRoute'>,
  vehicle: VehicleType | undefined,
): VehicleType {
  if (parcels.length > settings.maxStopsPerRoute) {
    refuse('route.full', `A route holds at most ${settings.maxStopsPerRoute} deliveries`);
  }
  if (vehicle !== undefined) {
    if (!carriesAll(settings.vehicles[vehicle], vehicle, parcels)) {
      refuse('route.over-capacity', `A ${vehicle} does not carry these deliveries together`);
    }
    return vehicle;
  }
  return (
    smallestVehicleFor(parcels, settings.vehicles) ??
    refuse('route.over-capacity', 'No vehicle of the Market carries these deliveries together')
  );
}

/** A new planned route over `parcels`, its visits ordered. */
export function planRoute(
  input: NewRoute,
  now: Temporal.Instant,
  settings: Pick<PlannerSettings, 'vehicles' | 'maxStopsPerRoute'>,
): DispatchRoute {
  if (isPastCutOff(input, now)) {
    refuse('route.past-cut-off', "The window's cut-off has passed: the plan is fixed");
  }
  for (const parcel of input.parcels) assertBelongs(input, parcel);
  if (input.parcels.length === 0 && input.vehicle === undefined) {
    refuse('route.vehicle-required', 'An empty route needs a vehicle');
  }
  const vehicle = vehicleFor(input.parcels, settings, input.vehicle);
  return {
    id: input.id,
    marketId: input.marketId,
    serviceAreaCode: input.serviceAreaCode,
    date: input.date,
    window: input.window,
    vehicle,
    status: 'PLANNED',
    locked: input.locked ?? false,
    stops: input.parcels.map(stopOf),
    visits: orderVisits(input.parcels),
    createdAt: now,
    version: 1,
  };
}

/** The planned route with these stops: visits ordered again, the vehicle checked. */
function replan(
  route: DispatchRoute,
  stops: readonly RouteStop[],
  settings: Pick<PlannerSettings, 'vehicles' | 'maxStopsPerRoute'>,
  vehicle: VehicleType | undefined,
): DispatchRoute {
  const parcels = stops.map(parcelOf);
  // Without a courier the route grows into a larger vehicle; with one, the vehicle is theirs.
  const chosen =
    vehicle ??
    (route.courierId !== undefined || stops.length === 0
      ? route.vehicle
      : carriesAll(settings.vehicles[route.vehicle], route.vehicle, parcels)
        ? route.vehicle
        : undefined);
  return {
    ...route,
    vehicle: vehicleFor(parcels, settings, chosen),
    stops,
    visits: orderVisits(parcels),
    version: route.version + 1,
  };
}

/**
 * The route after a dispatcher's edit by hand: locked when the Market locks manual edits, as it
 * was otherwise (an edit never unlocks a route).
 */
export function editedByHand(
  route: DispatchRoute,
  settings: Pick<PlannerSettings, 'lockManualEdits'>,
): DispatchRoute {
  return settings.lockManualEdits && !route.locked ? { ...route, locked: true } : route;
}

/**
 * Locks or unlocks a planned route before the cut-off (package 81): a locked route is left as it
 * is by auto-plan. Setting the state it already has changes nothing (`route` itself is returned).
 */
export function setRouteLock(
  route: DispatchRoute,
  locked: boolean,
  now: Temporal.Instant,
): DispatchRoute {
  assertChangeable(route, now);
  if (route.locked === locked) return route;
  return { ...route, locked, version: route.version + 1 };
}

/** Whether auto-plan may dissolve the route and plan its deliveries again: planned and unlocked. */
export function isReplannable(route: Pick<DispatchRoute, 'status' | 'locked'>): boolean {
  return route.status === 'PLANNED' && !route.locked;
}

/**
 * Adds a delivery to a planned route by hand before the cut-off; its visits are ordered again and
 * the route is locked when the Market locks manual edits.
 */
export function addStop(
  route: DispatchRoute,
  parcel: PlanParcel,
  now: Temporal.Instant,
  settings: EditSettings,
): DispatchRoute {
  assertChangeable(route, now);
  assertBelongs(route, parcel);
  if (route.stops.some((stop) => stop.deliveryId === parcel.deliveryId)) {
    refuse('route.already-on-route', 'The delivery is already on this route');
  }
  return editedByHand(
    replan(route, [...route.stops, stopOf(parcel)], settings, undefined),
    settings,
  );
}

/**
 * Takes a delivery off a planned route by hand before the cut-off; the route is locked when the
 * Market locks manual edits.
 */
export function removeStop(
  route: DispatchRoute,
  deliveryId: Id<'Delivery'>,
  now: Temporal.Instant,
  settings: EditSettings,
): DispatchRoute {
  assertChangeable(route, now);
  if (!route.stops.some((stop) => stop.deliveryId === deliveryId)) {
    refuse('route.not-on-route', 'The delivery is not on this route');
  }
  const replanned = replan(
    route,
    route.stops.filter((stop) => stop.deliveryId !== deliveryId),
    settings,
    undefined,
  );
  return editedByHand(replanned, settings);
}

/**
 * Names the courier and the vehicle they drive, before the cut-off; the route is locked when the
 * Market locks manual edits.
 */
export function assignRouteCourier(
  route: DispatchRoute,
  courierId: Id<'Courier'>,
  vehicle: VehicleType,
  now: Temporal.Instant,
  settings: EditSettings,
): DispatchRoute {
  assertChangeable(route, now);
  const replanned = replan({ ...route, courierId }, route.stops, settings, vehicle);
  return editedByHand({ ...replanned, visits: route.visits }, settings);
}

/**
 * Hands the route to its courier: every delivery is assigned to them (the caller assigns each
 * dispatch job in the same unit). Allowed after the cut-off: that is when the cut-off releases.
 */
export function releaseRoute(route: DispatchRoute, now: Temporal.Instant): DispatchRoute {
  if (route.status !== 'PLANNED') refuse('route.not-planned', `The route is ${route.status}`);
  if (route.courierId === undefined) refuse('route.no-courier', 'The route has no courier yet');
  if (route.stops.length === 0) refuse('route.empty', 'The route has no delivery');
  return { ...route, status: 'RELEASED', releasedAt: now, version: route.version + 1 };
}

/** Whether a planned route may be deleted: before the cut-off, or by the cut-off itself. */
export function assertDeletable(route: DispatchRoute, now: Temporal.Instant): void {
  assertChangeable(route, now);
}

/** What one delivery event means for its stop. */
export type StopReport =
  | { readonly kind: 'collected' }
  | { readonly kind: 'finished' }
  | { readonly kind: 'dropped' }
  | { readonly kind: 'none' };

/** The delivery statuses (as events carry them) that mean the parcel is on board. */
const ON_BOARD: ReadonlySet<string> = new Set([
  'picked-up',
  'at-dropoff',
  'delivery-failed',
  'returning',
]);
/** The statuses after which a delivery is over for its route. */
const OVER: ReadonlySet<string> = new Set(['delivered', 'returned']);

/**
 * What a delivery status event means for a route's stop. A planned route loses a delivery that
 * left `scheduled` (opened early, assigned by hand, cancelled). A released one loses a delivery
 * taken from its courier or given to another; its own courier's progress collects or finishes
 * the stop.
 */
export function reportOf(
  route: Pick<DispatchRoute, 'status' | 'courierId'>,
  event: {
    readonly status: string;
    readonly previousStatus: string;
    readonly courierId: string | null;
  },
): StopReport {
  if (event.status === 'cancelled') return { kind: 'dropped' };
  if (route.status === 'PLANNED') {
    return event.status === 'scheduled' ? { kind: 'none' } : { kind: 'dropped' };
  }
  if (event.status === 'dispatching') {
    // Release itself opens a scheduled delivery before assigning it.
    return event.previousStatus === 'scheduled' ? { kind: 'none' } : { kind: 'dropped' };
  }
  const ours = event.courierId === null || event.courierId === route.courierId;
  if (!ours) return { kind: 'dropped' };
  if (OVER.has(event.status)) return { kind: 'finished' };
  if (ON_BOARD.has(event.status)) return { kind: 'collected' };
  return { kind: 'none' };
}

/**
 * Applies one delivery event to the route's stop of that delivery: an event at or below the
 * version the stop followed, or for a delivery not on the route, changes nothing (`route` itself
 * is returned). A route whose every delivery is over, or that lost them all after release, is
 * done and forgets its drop-off points.
 */
export function followStop(
  route: DispatchRoute,
  deliveryId: Id<'Delivery'>,
  deliveryVersion: number,
  report: StopReport,
  now: Temporal.Instant,
): DispatchRoute {
  const stop = route.stops.find((s) => s.deliveryId === deliveryId);
  if (stop === undefined || route.status === 'DONE') return route;
  if (deliveryVersion <= stop.deliveryVersion) return route;
  let stops: RouteStop[];
  let visits = route.visits;
  if (report.kind === 'dropped') {
    stops = route.stops.filter((s) => s.deliveryId !== deliveryId);
    visits = visits.filter((v) => v.deliveryId !== deliveryId);
  } else {
    const state: StopState =
      report.kind === 'finished'
        ? 'FINISHED'
        : report.kind === 'collected' && stop.state === 'OPEN'
          ? 'COLLECTED'
          : stop.state;
    stops = route.stops.map((s) =>
      s.deliveryId === deliveryId ? { ...s, state, deliveryVersion } : s,
    );
  }
  let next: DispatchRoute = { ...route, stops, visits, version: route.version + 1 };
  if (next.status === 'RELEASED' && stops.some((s) => s.state !== 'OPEN')) {
    next = { ...next, status: 'IN_PROGRESS', startedAt: now };
  }
  const released = next.status === 'RELEASED' || next.status === 'IN_PROGRESS';
  if (released && stops.every((s) => s.state === 'FINISHED')) {
    next = {
      ...next,
      status: 'DONE',
      doneAt: now,
      stops: stops.map((s) => ({ ...s, dropoff: null })),
    };
  }
  return next;
}

/** Whether a visit is done, from its stop's state. */
export function visitDone(stop: Pick<RouteStop, 'state'>, kind: Visit['kind']): boolean {
  return kind === 'pickup' ? stop.state !== 'OPEN' : stop.state === 'FINISHED';
}

/** The planning facts of a stop, for estimating a planned or released route. */
export function parcelsOf(route: Pick<DispatchRoute, 'stops'>): PlanParcel[] {
  return route.stops.map(parcelOf);
}

/**
 * The places of a route in visiting order, for drawing it: each visit's pickup or drop-off; a
 * finished route's forgotten drop-offs are left out.
 */
export function routePoints(route: Pick<DispatchRoute, 'stops' | 'visits'>): GeoPoint[] {
  const byId = new Map(route.stops.map((stop) => [stop.deliveryId as string, stop]));
  const points: GeoPoint[] = [];
  for (const visit of route.visits) {
    const stop = byId.get(visit.deliveryId);
    if (stop === undefined) continue;
    const at = visit.kind === 'pickup' ? stop.pickup : stop.dropoff;
    if (at !== null) points.push(at);
  }
  return points;
}

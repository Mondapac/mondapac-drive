import { Temporal, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { isAtLeast, VEHICLE_TYPES, type Temperature, type VehicleType } from './courier';

/**
 * The scheduled-delivery planner's arithmetic (handoff 65): the day's delivery windows, the
 * order a courier visits a route's stops, its time estimate and the vehicle that carries it.
 * Straight lines times the Market's road factor, at its average speed: no paid optimiser.
 */

/** One delivery window of the Market's day, as `config/markets/<CODE>.json` names it. */
export interface PlannerWindowRule {
  readonly start: string;
  readonly end: string;
}

/** What one vehicle type carries, from the Market's rate card. */
export interface VehicleLimits {
  readonly maxWeightGrams: number;
  readonly maxVolumeLitres: number;
  readonly temperatures: readonly Temperature[];
}

/** The planner's settings: `dispatch.planner`, the Market's zone and its rate card's vehicles. */
export interface PlannerSettings {
  readonly timeZone: string;
  readonly windows: readonly PlannerWindowRule[];
  readonly cutOffMinutes: number;
  readonly maxStopsPerRoute: number;
  readonly serviceMinutesPerStop: number;
  readonly averageSpeedKmh: number;
  readonly roadFactor: number;
  /** A route changed by hand is locked from auto-plan (package 81). */
  readonly lockManualEdits: boolean;
  readonly vehicles: Readonly<Partial<Record<VehicleType, VehicleLimits>>>;
}

/** One scheduled delivery as the planner sees it: what it needs and where its stops are. */
export interface PlanParcel {
  readonly deliveryId: Id<'Delivery'>;
  readonly serviceAreaCode: string;
  readonly pickup: GeoPoint;
  readonly dropoff: GeoPoint;
  readonly minimumVehicle: VehicleType;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
  /** The window the customer was promised. */
  readonly window: { readonly start: Temporal.Instant; readonly end: Temporal.Instant };
}

export type VisitKind = 'pickup' | 'dropoff';

/** One place a courier goes on a route: a delivery's pickup or its drop-off. */
export interface Visit {
  readonly deliveryId: Id<'Delivery'>;
  readonly kind: VisitKind;
}

/** One window of one local day, as instants. */
export interface PlannerWindow {
  readonly index: number;
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
  /** After this the window's routes are fixed: released, or handed back to offering. */
  readonly cutOffAt: Temporal.Instant;
}

const minutesOf = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours! * 60 + minutes!;
};

/** The Market's windows on local day `date` (`YYYY-MM-DD`), in order. */
export function windowsOn(
  date: Temporal.PlainDate,
  settings: Pick<PlannerSettings, 'timeZone' | 'windows' | 'cutOffMinutes'>,
): PlannerWindow[] {
  const at = (time: string) => {
    const minutes = minutesOf(time);
    return date
      .toZonedDateTime({
        timeZone: settings.timeZone,
        plainTime: Temporal.PlainTime.from({
          hour: Math.floor(minutes / 60),
          minute: minutes % 60,
        }),
      })
      .toInstant();
  };
  return settings.windows.map((window, index) => {
    const start = at(window.start);
    return {
      index,
      start,
      end: at(window.end),
      cutOffAt: start.subtract({ minutes: settings.cutOffMinutes }),
    };
  });
}

/** The local day and window a delivery whose window starts at `start` belongs to, if any. */
export function windowOf(
  start: Temporal.Instant,
  settings: Pick<PlannerSettings, 'timeZone' | 'windows' | 'cutOffMinutes'>,
): { readonly date: Temporal.PlainDate; readonly window: PlannerWindow } | undefined {
  const date = start.toZonedDateTimeISO(settings.timeZone).toPlainDate();
  const window = windowsOn(date, settings).find(
    (w) =>
      Temporal.Instant.compare(w.start, start) <= 0 && Temporal.Instant.compare(start, w.end) < 0,
  );
  return window === undefined ? undefined : { date, window };
}

const EARTH_RADIUS_METRES = 6_371_008.8;
const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle distance in metres. */
export function straightLineMetres(from: GeoPoint, to: GeoPoint): number {
  const dLat = radians(to.lat - from.lat);
  const dLng = radians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(a)));
}

type ParcelPoints = Pick<PlanParcel, 'deliveryId' | 'pickup' | 'dropoff'>;

const pointOf = (byId: ReadonlyMap<string, ParcelPoints>, visit: Visit): GeoPoint => {
  const parcel = byId.get(visit.deliveryId)!;
  return visit.kind === 'pickup' ? parcel.pickup : parcel.dropoff;
};

/** The straight-line length of a visit order, in metres (no road factor). */
function lengthOf(visits: readonly Visit[], byId: ReadonlyMap<string, ParcelPoints>): number {
  let metres = 0;
  for (let i = 1; i < visits.length; i += 1) {
    metres += straightLineMetres(pointOf(byId, visits[i - 1]!), pointOf(byId, visits[i]!));
  }
  return metres;
}

/** Whether every drop-off comes after its own pickup. */
export function keepsPrecedence(visits: readonly Visit[]): boolean {
  const collected = new Set<string>();
  for (const visit of visits) {
    if (visit.kind === 'pickup') collected.add(visit.deliveryId);
    else if (!collected.has(visit.deliveryId)) return false;
  }
  return true;
}

const byIdOrder = (a: { deliveryId: string }, b: { deliveryId: string }) =>
  a.deliveryId < b.deliveryId ? -1 : a.deliveryId > b.deliveryId ? 1 : 0;

/** The most passes of 2-opt over one route: each pass is O(n^2) on at most 100 visits. */
const MAX_TWO_OPT_PASSES = 50;

/**
 * The order a courier visits a route's stops: nearest neighbour from the pickup of the delivery
 * whose window ends first (a drop-off is reachable once its pickup is done), then 2-opt moves
 * that shorten the path and keep every drop-off after its pickup. Deterministic: ties go by
 * delivery id, so the same stops always give the same order.
 */
export function orderVisits(
  parcels: readonly (ParcelPoints & Pick<PlanParcel, 'window'>)[],
): Visit[] {
  if (parcels.length === 0) return [];
  const byId = new Map<string, ParcelPoints>(parcels.map((p) => [p.deliveryId, p]));
  const first = [...parcels].sort(
    (a, b) => Temporal.Instant.compare(a.window.end, b.window.end) || byIdOrder(a, b),
  )[0]!;
  const visits: Visit[] = [{ deliveryId: first.deliveryId, kind: 'pickup' }];
  const open = new Set<Id<'Delivery'>>(parcels.map((p) => p.deliveryId));
  const onBoard = new Set<Id<'Delivery'>>([first.deliveryId]);
  open.delete(first.deliveryId);
  while (open.size > 0 || onBoard.size > 0) {
    const here = pointOf(byId, visits[visits.length - 1]!);
    const options: Visit[] = [
      ...[...open].map((deliveryId) => ({ deliveryId, kind: 'pickup' as const })),
      ...[...onBoard].map((deliveryId) => ({ deliveryId, kind: 'dropoff' as const })),
    ];
    let best = options[0]!;
    let bestMetres = Number.POSITIVE_INFINITY;
    for (const option of options) {
      const metres = straightLineMetres(here, pointOf(byId, option));
      const tie =
        metres === bestMetres &&
        `${option.deliveryId}${option.kind}` < `${best.deliveryId}${best.kind}`;
      if (metres < bestMetres || tie) {
        best = option;
        bestMetres = metres;
      }
    }
    visits.push(best);
    if (best.kind === 'pickup') {
      open.delete(best.deliveryId);
      onBoard.add(best.deliveryId);
    } else {
      onBoard.delete(best.deliveryId);
    }
  }
  return twoOpt(visits, byId);
}

function twoOpt(start: Visit[], byId: ReadonlyMap<string, ParcelPoints>): Visit[] {
  let visits = start;
  let length = lengthOf(visits, byId);
  for (let pass = 0; pass < MAX_TWO_OPT_PASSES; pass += 1) {
    let improved = false;
    for (let i = 1; i < visits.length - 1; i += 1) {
      for (let j = i + 1; j < visits.length; j += 1) {
        const candidate = [
          ...visits.slice(0, i),
          ...visits.slice(i, j + 1).reverse(),
          ...visits.slice(j + 1),
        ];
        if (!keepsPrecedence(candidate)) continue;
        const candidateLength = lengthOf(candidate, byId);
        // A millimetre's gain is noise: it would let rounding loop.
        if (candidateLength < length - 0.001) {
          visits = candidate;
          length = candidateLength;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return visits;
}

/** When the courier is expected at one visit. */
export interface VisitEstimate extends Visit {
  readonly at: Temporal.Instant;
}

export interface RouteEstimate {
  /** Road metres estimated from the first visit to the last. */
  readonly distanceMetres: number;
  /** Minutes from the first visit to the end of the last, stop time included. */
  readonly minutes: number;
  readonly visits: readonly VisitEstimate[];
  /** Deliveries whose drop-off is estimated after their window ends. */
  readonly lateDeliveryIds: readonly Id<'Delivery'>[];
}

/**
 * The route's time and distance if the courier starts at its first visit at `start`: each leg is
 * the straight line times the road factor at the average speed, and each visit takes the
 * Market's minutes per stop.
 */
export function estimateRoute(
  parcels: readonly PlanParcel[],
  visits: readonly Visit[],
  start: Temporal.Instant,
  settings: Pick<PlannerSettings, 'roadFactor' | 'averageSpeedKmh' | 'serviceMinutesPerStop'>,
): RouteEstimate {
  const byId = new Map<string, PlanParcel>(parcels.map((p) => [p.deliveryId, p]));
  const metresPerMinute = (settings.averageSpeedKmh * 1000) / 60;
  let minutes = 0;
  let metres = 0;
  const estimated: VisitEstimate[] = [];
  const late: Id<'Delivery'>[] = [];
  visits.forEach((visit, index) => {
    if (index > 0) {
      const leg =
        straightLineMetres(pointOf(byId, visits[index - 1]!), pointOf(byId, visit)) *
        settings.roadFactor;
      metres += leg;
      minutes += leg / metresPerMinute;
    }
    const at = start.add({ seconds: Math.round(minutes * 60) });
    estimated.push({ ...visit, at });
    if (visit.kind === 'dropoff') {
      const parcel = byId.get(visit.deliveryId)!;
      if (Temporal.Instant.compare(at, parcel.window.end) > 0) late.push(visit.deliveryId);
    }
    minutes += settings.serviceMinutesPerStop;
  });
  return {
    distanceMetres: Math.round(metres),
    minutes: Math.ceil(minutes),
    visits: estimated,
    lateDeliveryIds: late,
  };
}

/** Whether a vehicle of these limits carries every parcel at once (all may be on board together). */
export function carriesAll(
  limits: VehicleLimits | undefined,
  type: VehicleType,
  parcels: readonly Pick<
    PlanParcel,
    'minimumVehicle' | 'weightGrams' | 'volumeLitres' | 'temperature'
  >[],
): boolean {
  if (limits === undefined) return false;
  let grams = 0;
  let litres = 0;
  for (const parcel of parcels) {
    if (!isAtLeast(type, parcel.minimumVehicle)) return false;
    if (!limits.temperatures.includes(parcel.temperature)) return false;
    grams += parcel.weightGrams;
    litres += parcel.volumeLitres;
  }
  return grams <= limits.maxWeightGrams && litres <= limits.maxVolumeLitres;
}

/** The smallest vehicle type of the Market that carries every parcel at once, if any. */
export function smallestVehicleFor(
  parcels: readonly Pick<
    PlanParcel,
    'minimumVehicle' | 'weightGrams' | 'volumeLitres' | 'temperature'
  >[],
  vehicles: PlannerSettings['vehicles'],
): VehicleType | undefined {
  return VEHICLE_TYPES.find((type) => carriesAll(vehicles[type], type, parcels));
}

/** What auto-plan made of a window's unplanned deliveries. */
export interface AutoPlan {
  /** One group per new route, each with the vehicle that carries it. */
  readonly routes: readonly {
    readonly vehicle: VehicleType;
    readonly parcels: readonly PlanParcel[];
  }[];
  /** Deliveries no vehicle of the Market carries, even alone. */
  readonly unplaced: readonly Id<'Delivery'>[];
}

/**
 * Groups a window's unplanned deliveries into routes: a sweep by the angle of each drop-off
 * around the pickups' centre, filling a route while the smallest vehicle that carries it all
 * exists, it has at most `maxStopsPerRoute` deliveries and its estimate fits in the window.
 */
export function autoPlan(
  parcels: readonly PlanParcel[],
  window: Pick<PlannerWindow, 'start' | 'end'>,
  settings: PlannerSettings,
): AutoPlan {
  if (parcels.length === 0) return { routes: [], unplaced: [] };
  const centre = {
    lat: parcels.reduce((sum, p) => sum + p.pickup.lat, 0) / parcels.length,
    lng: parcels.reduce((sum, p) => sum + p.pickup.lng, 0) / parcels.length,
  };
  const angle = (p: PlanParcel) =>
    Math.atan2(p.dropoff.lat - centre.lat, p.dropoff.lng - centre.lng);
  const swept = [...parcels].sort((a, b) => angle(a) - angle(b) || byIdOrder(a, b));
  const windowMinutes = (window.end.epochMilliseconds - window.start.epochMilliseconds) / 60_000;

  const routes: { vehicle: VehicleType; parcels: PlanParcel[] }[] = [];
  const unplaced: Id<'Delivery'>[] = [];
  let current: PlanParcel[] = [];
  let vehicle: VehicleType | undefined;
  const fits = (group: readonly PlanParcel[]): VehicleType | undefined => {
    if (group.length > settings.maxStopsPerRoute) return undefined;
    const type = smallestVehicleFor(group, settings.vehicles);
    if (type === undefined) return undefined;
    if (group.length === 1) return type;
    const estimate = estimateRoute(group, orderVisits(group), window.start, settings);
    return estimate.minutes <= windowMinutes ? type : undefined;
  };
  for (const parcel of swept) {
    const grown = fits([...current, parcel]);
    if (grown !== undefined) {
      current.push(parcel);
      vehicle = grown;
      continue;
    }
    if (current.length > 0) routes.push({ vehicle: vehicle!, parcels: current });
    const alone = fits([parcel]);
    if (alone === undefined) {
      unplaced.push(parcel.deliveryId);
      current = [];
      vehicle = undefined;
    } else {
      current = [parcel];
      vehicle = alone;
    }
  }
  if (current.length > 0) routes.push({ vehicle: vehicle!, parcels: current });
  return { routes, unplaced };
}

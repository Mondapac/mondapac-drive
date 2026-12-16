// The delivery planner's data (handoff 65): the shapes of `GET dispatch/admin/planner/day` and the
// pure rules the screen draws from them. Times stay ISO instants; the zone is the Market's, sent
// by the API as `timeZone`. Nothing here names a Market.

import { dateFormat } from '../shared/intl.ts';
import type { Vehicle } from '../ops/types.ts';

export const PLANNER_PERMISSION = {
  view: 'dispatch.route.view',
  plan: 'dispatch.route.plan',
} as const;

export type Temperature = 'ambient' | 'chilled' | 'frozen';
export type RouteStatus = 'PLANNED' | 'RELEASED' | 'IN_PROGRESS' | 'DONE';

export interface Point {
  readonly lat: number;
  readonly lng: number;
}

export interface Parcel {
  readonly deliveryId: string;
  readonly serviceArea: string;
  readonly pickup: Point;
  readonly dropoff: Point;
  readonly minimumVehicle: Vehicle;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
  readonly window: { readonly start: string; readonly end: string };
}

export interface RouteStop extends Omit<Parcel, 'serviceArea' | 'dropoff'> {
  readonly state: 'OPEN' | 'COLLECTED' | 'FINISHED';
  readonly dropoff: Point | null;
}

export interface Route {
  readonly id: string;
  readonly serviceArea: string;
  readonly date: string;
  readonly windowIndex: number;
  readonly vehicle: Vehicle;
  readonly courierId: string | null;
  readonly status: RouteStatus;
  /** Kept out of auto-plan: locked by a dispatcher or changed by hand (package 81). */
  readonly locked: boolean;
  readonly pastCutOff: boolean;
  readonly releasedAt: string | null;
  readonly stops: readonly RouteStop[];
  readonly visits: readonly {
    readonly deliveryId: string;
    readonly kind: 'pickup' | 'dropoff';
    readonly at: string;
  }[];
  readonly distanceMetres: number;
  readonly minutes: number;
  readonly lateDeliveryIds: readonly string[];
  /**
   * Where the estimate comes from (handoff 83): road seconds from the self-hosted OSRM matrix,
   * or straight lines. Absent from an older API: straight.
   */
  readonly estimateSource?: EstimateSource;
  /** While the Market's road matrix is in shadow: the road estimate beside the straight one. */
  readonly shadow?: ShadowEstimate | null;
  readonly load: {
    readonly weightGrams: number;
    readonly volumeLitres: number;
    readonly maxWeightGrams: number;
    readonly maxVolumeLitres: number;
  };
}

export type EstimateSource = 'road' | 'straight';

/** The road estimate shown beside a straight-line route in shadow (handoff 83). */
export interface ShadowEstimate {
  readonly minutes: number;
  readonly distanceMetres: number;
  readonly lateDeliveryIds: readonly string[];
  /** Road minutes the road order saves over the order the route keeps. */
  readonly savedMinutes: number;
}

/** The road matrix state of the Market: off, shadow (road shown beside) or on. */
export type RoadMatrixState = 'off' | 'shadow' | 'on';

/**
 * The route's estimate badge: `road` or `straight`, and in shadow the road minutes beside, or
 * nothing when the Market's road matrix is off (the planner looks as it did).
 */
export function estimateBadge(
  route: Pick<Route, 'estimateSource' | 'shadow'>,
  state: RoadMatrixState | undefined,
): { readonly source: EstimateSource; readonly shadow: ShadowEstimate | null } | null {
  if (state === undefined || state === 'off') return null;
  return { source: route.estimateSource ?? 'straight', shadow: route.shadow ?? null };
}

/**
 * The points of a route in visiting order (its `visits`: each stop's pickup, then drop-off), for
 * the map. A drop-off the API no longer shows (null) is left out.
 */
export function routeLine(route: Pick<Route, 'stops' | 'visits'>): Point[] {
  const stops = new Map(route.stops.map((stop) => [stop.deliveryId, stop]));
  const points: Point[] = [];
  for (const visit of route.visits) {
    const stop = stops.get(visit.deliveryId);
    const at = visit.kind === 'pickup' ? stop?.pickup : stop?.dropoff;
    if (at !== undefined && at !== null) points.push(at);
  }
  return points;
}

export interface PlannerWindow {
  readonly index: number;
  readonly start: string;
  readonly end: string;
  readonly cutOffAt: string;
  readonly pastCutOff: boolean;
  readonly unplanned: readonly Parcel[];
  readonly routes: readonly Route[];
}

export interface PlannerRules {
  readonly cutOffMinutes: number;
  readonly maxStopsPerRoute: number;
  readonly serviceMinutesPerStop: number;
  readonly averageSpeedKmh: number;
  /** The Market's road matrix state (handoff 83); absent from an older API: off. */
  readonly roadMatrix?: RoadMatrixState;
}

export interface PlannerDay {
  readonly date: string;
  readonly timeZone: string;
  readonly serviceAreas: readonly string[];
  readonly rules: PlannerRules;
  readonly windows: readonly PlannerWindow[];
  readonly outsideWindows: readonly Parcel[];
  readonly truncated: boolean;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether the text is a real calendar day, YYYY-MM-DD. */
export function isDay(text: string): boolean {
  const match = DAY.exec(text);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** The calendar day of an instant in a zone, YYYY-MM-DD. */
export function dayIn(at: Date, timeZone: string): string {
  const parts = dateFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** `days` after a calendar day (negative: before). */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** The day the planner opens on: tomorrow, in the Market's zone. */
export function tomorrowIn(now: Date, timeZone: string): string {
  return addDays(dayIn(now, timeZone), 1);
}

/** The day and area a page URL asks for; a bad day falls back to tomorrow, a bad area to all. */
export function planQuery(
  raw: { readonly date?: string | undefined; readonly area?: string | undefined },
  now: Date,
  timeZone: string,
): { readonly date: string; readonly area: string } {
  const date = raw.date !== undefined && isDay(raw.date) ? raw.date : tomorrowIn(now, timeZone);
  const area = raw.area !== undefined && /^[A-Za-z0-9_.-]{1,64}$/.test(raw.area) ? raw.area : '';
  return { date, area };
}

/** The API path of a day's plan. */
export function dayPath(date: string, area: string): string {
  const query = area === '' ? '' : `&serviceArea=${encodeURIComponent(area)}`;
  return `dispatch/admin/planner/day?date=${date}${query}`;
}

/** A clock time of an instant in a zone ("9:00 am"). */
export function clock(iso: string, locale: string, timeZone: string): string {
  return dateFormat(locale, { timeStyle: 'short', timeZone }).format(new Date(iso));
}

export interface WindowCounts {
  readonly booked: number;
  readonly planned: number;
  readonly unplanned: number;
  readonly routes: number;
  /** Stop places: routes times the most stops one route may take. */
  readonly capacity: number;
}

/** The counts a window's header shows. Booked is planned plus unplanned. */
export function windowCounts(window: PlannerWindow, rules: PlannerRules): WindowCounts {
  const planned = window.routes.reduce((sum, route) => sum + route.stops.length, 0);
  return {
    booked: planned + window.unplanned.length,
    planned,
    unplanned: window.unplanned.length,
    routes: window.routes.length,
    capacity: window.routes.length * rules.maxStopsPerRoute,
  };
}

/** A route's stops in the order the courier meets them (first visit of each), then as sent. */
export function orderedStops(route: Route): readonly RouteStop[] {
  const first = new Map<string, number>();
  route.visits.forEach((visit, index) => {
    if (!first.has(visit.deliveryId)) first.set(visit.deliveryId, index);
  });
  const rank = (stop: RouteStop) => first.get(stop.deliveryId) ?? Number.MAX_SAFE_INTEGER;
  return route.stops
    .map((stop, index) => ({ stop, index }))
    .sort((a, b) => rank(a.stop) - rank(b.stop) || a.index - b.index)
    .map((entry) => entry.stop);
}

/** When the route reaches a stop's pickup and drop-off; null where the route has no visit. */
export function etasOf(
  route: Route,
  deliveryId: string,
): { readonly pickup: string | null; readonly dropoff: string | null } {
  const at = (kind: 'pickup' | 'dropoff') =>
    route.visits.find((visit) => visit.deliveryId === deliveryId && visit.kind === kind)?.at ??
    null;
  return { pickup: at('pickup'), dropoff: at('dropoff') };
}

/** Share of a load used, 0 to 100 for the bar; the true value may exceed it. */
export function loadPercent(used: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.round((used / max) * 100));
}

/** The load bar's tone: critical at or over the maximum, attention from 90 percent. */
export function loadTone(used: number, max: number): 'ok' | 'attention' | 'critical' {
  if (max > 0 && used > max) return 'critical';
  return max > 0 && used / max >= 0.9 ? 'attention' : 'ok';
}

/** Whether planning actions may touch a route: planner may plan, route still planned, not past cut-off. */
export function editable(route: Route, window: PlannerWindow, canPlan: boolean): boolean {
  return canPlan && route.status === 'PLANNED' && !route.pastCutOff && !window.pastCutOff;
}

/** The routes a delivery may move to: editable routes of the same window and service area. */
export function moveTargets(
  window: PlannerWindow,
  parcel: Pick<Parcel, 'serviceArea'> | { readonly serviceArea?: string },
  fromRouteId: string | null,
  canPlan: boolean,
): readonly Route[] {
  return window.routes.filter(
    (route) =>
      route.id !== fromRouteId &&
      editable(route, window, canPlan) &&
      (parcel.serviceArea === undefined || route.serviceArea === parcel.serviceArea),
  );
}

/** A parcel's weight in kilograms, one decimal at most. */
export function kilograms(grams: number): number {
  return Math.round(grams / 100) / 10;
}

/** A route's distance in kilometres, one decimal at most. */
export function kilometres(metres: number): number {
  return Math.round(metres / 100) / 10;
}

/** The API path of a route's line on the map (along the roads, or straight). */
export function linePath(routeId: string): string {
  return `dispatch/admin/planner/routes/${routeId}/line`;
}

/** The API path that locks a route from auto-plan, or unlocks it. */
export function lockPath(routeId: string): string {
  return `dispatch/admin/planner/routes/${routeId}/lock`;
}

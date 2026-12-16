import type {
  GeoPoint,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { VehicleType } from '../domain/courier';
import type { DispatchRoute } from '../domain/route';
import type { PlanParcel, PlannerSettings } from '../domain/route-planning';

/**
 * The routes of one Market (handoff 65). Every method runs inside the caller's unit of work:
 * reads in a read-only or read-write unit, writes in a read-write one.
 */
export interface RouteRepository {
  findById(market: MarketContext, id: Id<'DispatchRoute'>): Promise<DispatchRoute | undefined>;
  /** The route holding this delivery, whatever its status. */
  findByDelivery(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DispatchRoute | undefined>;
  /** The routes of one local day, optionally of one service area, by window then creation. */
  findOnDate(
    market: MarketContext,
    date: Temporal.PlainDate,
    serviceAreaCode: string | undefined,
  ): Promise<DispatchRoute[]>;
  /** The courier's released or started routes, earliest window first. */
  findActiveFor(market: MarketContext, courierId: Id<'Courier'>): Promise<DispatchRoute[]>;
  /** Planned routes whose cut-off is at or before `now`, oldest first, at most `limit`. */
  findPlannedPastCutOff(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<Id<'DispatchRoute'>[]>;
  insert(market: MarketContext, route: DispatchRoute): Promise<void>;
  /**
   * Saves `route` (version n + 1) over version n, its stops replaced. Throws
   * `StaleAggregateError` when the stored version is no longer n.
   */
  update(market: MarketContext, route: DispatchRoute): Promise<void>;
  /** Deletes a planned route of version `version` and its stops. */
  delete(market: MarketContext, route: DispatchRoute): Promise<void>;
}
export const ROUTE_REPOSITORY = Symbol('RouteRepository');

/** The planner's read of scheduled deliveries still waiting and on no route. */
export interface PlannerReads {
  /**
   * Waiting scheduled jobs on no route whose window starts in `[from, to)`, optionally of one
   * service area, window start first, at most `limit`.
   */
  unplanned(
    market: MarketContext,
    range: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    serviceAreaCode: string | undefined,
    limit: number,
  ): Promise<PlanParcel[]>;
}
export const PLANNER_READS = Symbol('PlannerReads');

/** The planner's settings of the Markets this deployment hosts, read per use. */
export interface PlannerSettingsProvider {
  get(marketId: MarketId): PlannerSettings;
  /** The Market's service area codes, for checking a requested area. */
  serviceAreas(marketId: MarketId): readonly string[];
}
export const PLANNER_SETTINGS = Symbol('PlannerSettingsProvider');

/** A line the panel draws on a map: along the roads, or straight between the points. */
export interface MapLine {
  readonly source: 'road' | 'straight';
  readonly points: readonly GeoPoint[];
}

/**
 * The line through points in order for a vehicle (package 81): never throws, falls back to the
 * straight line. Bound to platform routing's road lines (self-hosted OSRM).
 */
export interface MapLines {
  lineThrough(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: VehicleType,
  ): Promise<MapLine>;
}
export const MAP_LINES = Symbol('DispatchMapLines');

/** Why no road matrix was given (handoff 83): the planner then keeps the straight line. */
export type PlannerMatrixFallback =
  'off' | 'no-osrm' | 'vehicle' | 'too-many-points' | 'breaker-open' | 'failed' | 'no-route';

export type PlannerMatrixAnswer =
  | {
      readonly kind: 'road';
      readonly matrix: {
        readonly seconds: readonly (readonly (number | null)[])[];
        readonly metres: readonly (readonly (number | null)[])[];
      };
      readonly cached: boolean;
    }
  | { readonly kind: 'fallback'; readonly reason: PlannerMatrixFallback };

/**
 * Road seconds and metres between points for a vehicle (handoff 83): never throws, answers a
 * fallback reason instead. Bound to platform routing's road matrices (self-hosted OSRM).
 */
export interface PlannerMatrices {
  matrixOf(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: VehicleType,
  ): Promise<PlannerMatrixAnswer>;
}
export const PLANNER_MATRICES = Symbol('PlannerMatrices');

/** The planner's road matrix metrics (handoff 83). */
export interface PlannerMetrics {
  /** One matrix asked: answered by OSRM, from the cache, or a fallback with its reason. */
  matrix(marketId: MarketId, outcome: 'road' | 'cached' | PlannerMatrixFallback): void;
  /** Shadow: a route planned on straight lines, and the road minutes a road order would save. */
  shadowSaved(marketId: MarketId, minutes: number): void;
}
export const PLANNER_METRICS = Symbol('PlannerMetrics');

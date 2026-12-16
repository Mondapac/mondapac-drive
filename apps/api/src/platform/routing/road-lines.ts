import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  geoPoint,
  type Clock,
  type GeoPoint,
  type MarketContext,
  type MarketId,
} from '@mondapac-drive/shared-kernel';
import type { MarketConfig } from '../market-config/market-config';
import { CircuitBreaker } from './circuit-breaker';
import { DEFAULT_ROUTING_CONFIG, type RoutingVehicleType } from './routing-config';
import type { OsrmClient } from './travel-times';

// Road lines for the panel's maps (package 81): the line of a planned route or of one delivery,
// along the roads from the self-hosted OSRM (no per-call cost; never Google or another paid
// service), or the straight polyline through the same points. Points are personal data (drop-off
// points): never logged, and kept in the cache only under a hash.

export type LineSource = 'road' | 'straight';

export interface RoadLine {
  readonly source: LineSource;
  /** The line, in order; at most {@link MAX_LINE_COORDINATES} points of at most 4 decimals. */
  readonly points: readonly GeoPoint[];
}

/** The most points (stops in visiting order) one line is asked through. */
export const MAX_ROAD_LINE_POINTS = 100;
/** The most points one answered line holds; a longer road line is thinned evenly. */
export const MAX_LINE_COORDINATES = 2000;
/** The most lines kept in the cache of this process. */
export const MAX_CACHED_LINES = 500;

/** The Market's road line settings (`dispatch.planner`). */
export interface RoadLineSettings {
  readonly enabled: boolean;
  readonly timeoutMs: number;
  readonly cacheSeconds: number;
}

export function roadLineSettingsOf(config: MarketConfig): RoadLineSettings {
  const planner = config.dispatch.planner;
  return {
    enabled: planner.roadLines,
    timeoutMs: planner.roadLineTimeoutMs,
    cacheSeconds: planner.roadLineCacheSeconds,
  };
}

/**
 * The line through points in order. Never throws: without OSRM, with the Market's setting off,
 * for a bicycle (OSRM serves the car profile only), past {@link MAX_ROAD_LINE_POINTS}, on a
 * timeout, an error, a malformed answer or while the breaker is open, it is the straight line.
 */
export interface RoadLines {
  lineThrough(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: RoutingVehicleType,
  ): Promise<RoadLine>;
}
export const ROAD_LINES = Symbol('RoadLines');

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

/** Points rounded to 4 decimals (about 11 m), without a point equal to the one before it. */
function tidy(points: readonly GeoPoint[]): GeoPoint[] {
  const out: GeoPoint[] = [];
  for (const point of points) {
    const at = { lat: round4(point.lat), lng: round4(point.lng) };
    const last = out[out.length - 1];
    if (last !== undefined && last.lat === at.lat && last.lng === at.lng) continue;
    out.push(at);
  }
  return out;
}

/** At most `max` points, taken evenly, the first and the last always kept. */
export function thinned<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return [...points];
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]!);
}

/** The straight polyline through the points, tidied. */
export function straightLine(points: readonly GeoPoint[]): RoadLine {
  return { source: 'straight', points: tidy(points) };
}

/**
 * The line of an OSRM `route` answer (`geometries=geojson`): the first route's LineString, its
 * coordinates `[lng, lat]`. Undefined for any other answer (no route, an error code, a malformed
 * or out-of-range coordinate).
 */
export function parseOsrmLine(body: unknown): GeoPoint[] | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { code, routes } = body as { code?: unknown; routes?: unknown };
  if (code !== 'Ok' || !Array.isArray(routes)) return undefined;
  const geometry = (routes[0] as { geometry?: unknown } | undefined)?.geometry;
  if (typeof geometry !== 'object' || geometry === null) return undefined;
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };
  if (type !== 'LineString' || !Array.isArray(coordinates) || coordinates.length < 2) {
    return undefined;
  }
  const points: GeoPoint[] = [];
  for (const pair of coordinates as unknown[]) {
    if (!Array.isArray(pair) || pair.length < 2) return undefined;
    const [lng, lat] = pair as unknown[];
    if (typeof lat !== 'number' || typeof lng !== 'number') return undefined;
    try {
      points.push(geoPoint(lat, lng));
    } catch {
      return undefined;
    }
  }
  return points;
}

/**
 * {@link RoadLines} over the deployment's OSRM (`OSRM_URL`) and each Market's
 * `dispatch.planner` road line settings, read per call so a panel change applies at once. One
 * circuit breaker per Market (its `routing.circuitBreaker` thresholds); lines are cached in this
 * process by Market, profile and the ordered points (hashed), for the Market's cache seconds.
 */
export class OsrmRoadLines implements RoadLines {
  readonly #logger = new Logger('RoadLines');
  readonly #breakers = new Map<MarketId, CircuitBreaker>();
  readonly #cache = new Map<string, { readonly line: RoadLine; readonly expiresAtMs: number }>();

  constructor(
    private readonly markets: { get(marketId: MarketId): MarketConfig },
    private readonly osrm: Pick<OsrmClient, 'route'> | undefined,
    private readonly clock: Clock,
  ) {}

  async lineThrough(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: RoutingVehicleType,
  ): Promise<RoadLine> {
    const straight = straightLine(points);
    const config = this.markets.get(market.marketId);
    const settings = roadLineSettingsOf(config);
    const osrm = this.osrm;
    if (
      osrm === undefined ||
      !settings.enabled ||
      vehicle === 'bicycle' ||
      straight.points.length < 2 ||
      points.length > MAX_ROAD_LINE_POINTS
    ) {
      return straight;
    }
    const key = this.#key(market.marketId, straight.points);
    const nowMs = this.clock.now().epochMilliseconds;
    const cached = this.#cache.get(key);
    if (cached !== undefined && cached.expiresAtMs > nowMs) return cached.line;
    if (cached !== undefined) this.#cache.delete(key);

    const breaker = this.#breaker(market.marketId, config);
    if (!breaker.tryAcquire()) return straight;
    let line: GeoPoint[] | undefined;
    try {
      line = parseOsrmLine(await osrm.route(straight.points, settings.timeoutMs));
    } catch (error) {
      breaker.recordFailure();
      this.#logger.warn({
        msg: 'road line unavailable: straight line',
        code: 'routing.osrm-line-failed',
        marketId: market.marketId,
        // The name only: a message could carry the request URL, and with it the stops (I1).
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return straight;
    }
    if (line === undefined) {
      // OSRM answered, without a usable route (no road, a malformed answer): not an outage.
      breaker.recordNeutral();
      return straight;
    }
    breaker.recordSuccess();
    const road: RoadLine = {
      source: 'road',
      points: thinned(tidy(line), MAX_LINE_COORDINATES),
    };
    if (settings.cacheSeconds > 0) {
      if (this.#cache.size >= MAX_CACHED_LINES) {
        const oldest = this.#cache.keys().next().value;
        if (oldest !== undefined) this.#cache.delete(oldest);
      }
      this.#cache.set(key, { line: road, expiresAtMs: nowMs + settings.cacheSeconds * 1000 });
    }
    return road;
  }

  #key(marketId: MarketId, points: readonly GeoPoint[]): string {
    const text = points.map((point) => `${point.lng},${point.lat}`).join(';');
    return `${marketId}:driving:${createHash('sha256').update(text).digest('base64url')}`;
  }

  #breaker(marketId: MarketId, config: MarketConfig): CircuitBreaker {
    let breaker = this.#breakers.get(marketId);
    if (breaker === undefined) {
      const thresholds = (config.routing ?? DEFAULT_ROUTING_CONFIG).circuitBreaker;
      breaker = new CircuitBreaker(this.clock, thresholds.failureThreshold, thresholds.openSeconds);
      this.#breakers.set(marketId, breaker);
    }
    return breaker;
  }
}

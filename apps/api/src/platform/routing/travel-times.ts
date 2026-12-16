import { Logger } from '@nestjs/common';
import type { Clock, GeoPoint, MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import { CircuitBreaker } from './circuit-breaker';
import type { GoogleRoutesClient, HttpFetch } from './google-routes-client';
import type { MarketRouting } from './resilient-routing-provider';
import { DEFAULT_ROUTING_CONFIG, type RoutingVehicleType } from './routing-config';
import { StraightLineRouter } from './straight-line-router';

// Travel times to one point for dispatch's ranking (handoff 80, owner decision 8): a self-hosted
// OSRM (no per-call cost) and Google's route matrix for the few best, under a monthly cap.
// Coordinates are personal data (couriers' live positions): never logged.

export type TravelSource = 'osrm' | 'google';

/** The most origins one call may carry: dispatch asks for its top K (at most 25). */
export const MAX_TRAVEL_ORIGINS = 25;

/**
 * What a paid source may use: `takeElements(n)` takes `n` elements of the caller's budget (the
 * monthly cap, counted where it holds across processes) and answers whether it could. Without
 * it a paid source is not asked at all.
 */
export interface TravelBudget {
  readonly takeElements?: (count: number) => Promise<boolean>;
}

/**
 * Seconds from many origins to one destination. Never throws: a source that is unconfigured,
 * down, open-circuited or over its budget answers undefined, and the caller keeps its
 * straight-line estimate.
 */
export interface TravelTimeMatrix {
  secondsTo(
    market: MarketContext,
    origins: readonly GeoPoint[],
    destination: GeoPoint,
    vehicle: RoutingVehicleType,
    source: TravelSource,
    budget?: TravelBudget,
  ): Promise<readonly (number | null)[] | undefined>;
  /** The straight-line estimate of the Market's routing section, in seconds. */
  straightSeconds(
    market: MarketContext,
    origin: GeoPoint,
    destination: GeoPoint,
    vehicle: RoutingVehicleType,
  ): number;
}
export const TRAVEL_TIME_MATRIX = Symbol('TravelTimeMatrix');

/** OSRM's `table` service for one profile (the car profile; a bicycle keeps its estimate). */
export class OsrmClient {
  readonly #fetch: HttpFetch;

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    fetchFn?: HttpFetch,
  ) {
    this.#fetch = fetchFn ?? ((url, init) => fetch(url, init));
  }

  /** @throws Error on an outage, a timeout or a malformed answer. */
  async durations(origins: readonly GeoPoint[], destination: GeoPoint): Promise<(number | null)[]> {
    const points = [...origins, destination]
      .map((point) => `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`)
      .join(';');
    const sources = origins.map((_, index) => index).join(';');
    const url =
      `${this.baseUrl.replace(/\/+$/u, '')}/table/v1/driving/${points}` +
      `?sources=${sources}&destinations=${origins.length}&annotations=duration`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.#fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`osrm.status-${response.status}`);
      const body = (await response.json()) as { code?: unknown; durations?: unknown };
      if (body.code !== 'Ok' || !Array.isArray(body.durations)) throw new Error('osrm.malformed');
      return origins.map((_, index) => {
        const row: unknown = (body.durations as unknown[])[index];
        const cell = Array.isArray(row) ? (row[0] as unknown) : null;
        return typeof cell === 'number' && Number.isFinite(cell) && cell >= 0 ? cell : null;
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * OSRM's `route` service through `points` in order (car profile, `geometries=geojson`,
   * `overview=full`): the raw answer, parsed by the caller. `timeoutMs` overrides the client's.
   * @throws Error on an outage, a timeout or a non-2xx answer.
   */
  async route(points: readonly GeoPoint[], timeoutMs = this.timeoutMs): Promise<unknown> {
    const path = points.map((point) => `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`).join(';');
    const url =
      `${this.baseUrl.replace(/\/+$/u, '')}/route/v1/driving/${path}` +
      '?overview=full&geometries=geojson&steps=false&alternatives=false';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.#fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`osrm.status-${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * {@link TravelTimeMatrix} over OSRM (`OSRM_URL`, one for the deployment) and each Market's
 * Google client (its routing section and key). Each source has its own circuit breaker with the
 * Market's thresholds. Google is asked only when the caller's budget takes the call's elements
 * (dispatch counts them in the database per Market and month, so the cap holds across API
 * processes and restarts; package 81). A budget that refuses or fails costs nothing.
 */
export class RoutingTravelTimes implements TravelTimeMatrix {
  readonly #logger = new Logger('TravelTimes');
  readonly #breakers = new Map<string, CircuitBreaker>();

  constructor(
    private readonly markets: ReadonlyMap<MarketId, MarketRouting>,
    private readonly osrm: OsrmClient | undefined,
    private readonly clock: Clock,
  ) {}

  straightSeconds(
    market: MarketContext,
    origin: GeoPoint,
    destination: GeoPoint,
    vehicle: RoutingVehicleType,
  ): number {
    const config = this.markets.get(market.marketId)?.config ?? DEFAULT_ROUTING_CONFIG;
    return new StraightLineRouter(config.straightLine).route(origin, destination, vehicle)
      .durationSeconds;
  }

  async secondsTo(
    market: MarketContext,
    origins: readonly GeoPoint[],
    destination: GeoPoint,
    vehicle: RoutingVehicleType,
    source: TravelSource,
    budget: TravelBudget = {},
  ): Promise<readonly (number | null)[] | undefined> {
    if (origins.length === 0) return [];
    if (origins.length > MAX_TRAVEL_ORIGINS) return undefined;
    const routing = this.markets.get(market.marketId);
    const config = routing?.config ?? DEFAULT_ROUTING_CONFIG;
    const breaker = this.#breaker(`${market.marketId}:${source}`, config.circuitBreaker);
    let call: (() => Promise<(number | null)[]>) | undefined;
    if (source === 'osrm') {
      const osrm = this.osrm;
      // OSRM's car profile: a bicycle keeps its straight-line estimate.
      if (osrm === undefined || vehicle === 'bicycle') return undefined;
      call = () => osrm.durations(origins, destination);
    } else {
      const google: GoogleRoutesClient | undefined = routing?.road;
      if (google === undefined) return undefined;
      call = async () =>
        (await google.matrix(origins, [destination], vehicle)).map(
          (row) => row[0]?.durationSeconds ?? null,
        );
    }
    if (!breaker.tryAcquire()) return undefined;
    // Counted only for a call that goes out; over the cap, or with no budget, nothing is asked.
    if (source === 'google' && !(await this.#took(budget, origins.length))) {
      breaker.recordNeutral();
      return undefined;
    }
    try {
      const answer = await call();
      breaker.recordSuccess();
      return answer;
    } catch (error) {
      breaker.recordFailure();
      this.#logger.warn({
        msg: 'travel times unavailable: straight-line estimate',
        code: `routing.${source}-failed`,
        marketId: market.marketId,
        reason: error instanceof Error ? error.message.slice(0, 80) : 'unknown',
      });
      return undefined;
    }
  }

  /** Whether the budget took the elements; a missing or failing budget takes nothing. */
  async #took(budget: TravelBudget, count: number): Promise<boolean> {
    if (budget.takeElements === undefined) return false;
    try {
      return await budget.takeElements(count);
    } catch {
      this.#logger.warn({
        msg: 'paid routing budget unavailable: straight-line estimate',
        code: 'routing.budget-failed',
      });
      return false;
    }
  }

  #breaker(key: string, config: { failureThreshold: number; openSeconds: number }) {
    let breaker = this.#breakers.get(key);
    if (breaker === undefined) {
      breaker = new CircuitBreaker(this.clock, config.failureThreshold, config.openSeconds);
      this.#breakers.set(key, breaker);
    }
    return breaker;
  }
}

/** The OSRM client from `OSRM_URL` (http or https), or none with a warning when unset. */
export function osrmFor(
  env: Record<string, string | undefined>,
  timeoutMs: number,
  logger: Pick<Logger, 'warn'> = new Logger('TravelTimes'),
): OsrmClient | undefined {
  const url = env.OSRM_URL?.trim();
  if (url === undefined || url === '') {
    logger.warn({
      msg: 'OSRM_URL unset: road ETAs from Google or straight line only',
      code: 'routing.osrm-missing',
    });
    return undefined;
  }
  if (!/^https?:\/\/[^\s/?#]+(?::\d+)?(?:\/[^\s?#]*)?$/u.test(url)) {
    logger.warn({ msg: 'OSRM_URL is not an http(s) URL: ignored', code: 'routing.osrm-invalid' });
    return undefined;
  }
  return new OsrmClient(url, timeoutMs);
}

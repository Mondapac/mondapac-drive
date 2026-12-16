import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Clock, GeoPoint, MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketConfig } from '../market-config/market-config';
import { CircuitBreaker } from './circuit-breaker';
import type { HttpFetch } from './google-routes-client';
import { DEFAULT_ROUTING_CONFIG, type RoutingVehicleType } from './routing-config';

// Road matrices for the scheduled planner (handoff 83): road seconds and metres between every
// pair of a route's stops, from one call to the self-hosted OSRM's `table` service (no per-call
// cost; never Google or another paid service). Points are personal data (drop-off points): never
// logged, and kept in the cache only under a hash.

/** The Market's matrix setting: off, shadow (computed and shown only) or on. */
export type RoadMatrixState = 'off' | 'shadow' | 'on';

/** The Market's road matrix settings (`dispatch.planner.roadMatrix`). */
export interface RoadMatrixSettings {
  readonly state: RoadMatrixState;
  readonly timeoutMs: number;
  readonly maxPoints: number;
  readonly cacheSeconds: number;
  readonly concurrency: number;
}

/** OSRM's own default limit of points in one `table` call. */
export const MAX_ROAD_MATRIX_POINTS = 100;
/** The most matrices kept in the cache of this process. */
export const MAX_CACHED_MATRICES = 500;
/** The most cells (n x n per matrix) the cache holds: bounds its memory (Hassan M2). */
export const MAX_CACHED_CELLS = 500_000;
/** A leg longer than a day or 2000 km is not a city leg: the answer is not trusted (L2). */
const MAX_LEG_SECONDS = 86_400;
const MAX_LEG_METRES = 2_000_000;

/**
 * Road seconds and metres from point i (row) to point j (column), in the order asked. A cell is
 * null where OSRM found no road between the two.
 */
export interface RoadMatrix {
  readonly seconds: readonly (readonly (number | null)[])[];
  readonly metres: readonly (readonly (number | null)[])[];
}

/** Why a matrix was not given: the caller then keeps its straight-line estimate. */
export type RoadMatrixFallback =
  'off' | 'no-osrm' | 'vehicle' | 'too-many-points' | 'breaker-open' | 'failed' | 'no-route';

export type RoadMatrixAnswer =
  | { readonly kind: 'road'; readonly matrix: RoadMatrix; readonly cached: boolean }
  | { readonly kind: 'fallback'; readonly reason: RoadMatrixFallback };

/**
 * The road matrix between points. Never throws: without OSRM, with the Market's setting off, for
 * a bicycle (OSRM serves the car profile only), past the Market's `maxPoints`, on a timeout, an
 * error, a malformed answer or while the breaker is open, it answers a fallback.
 */
export interface RoadMatrices {
  matrixOf(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: RoutingVehicleType,
  ): Promise<RoadMatrixAnswer>;
}
export const ROAD_MATRICES = Symbol('RoadMatrices');

export function roadMatrixSettingsOf(config: MarketConfig): RoadMatrixSettings {
  return config.dispatch.planner.roadMatrix;
}

const within = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

/** One n x n table of the answer (cells past `max` as null), or undefined when it is not one. */
function tableOf(value: unknown, n: number, max: number): (number | null)[][] | undefined {
  if (!Array.isArray(value) || value.length !== n) return undefined;
  const rows: (number | null)[][] = [];
  for (const row of value as unknown[]) {
    if (!Array.isArray(row) || row.length !== n) return undefined;
    rows.push((row as unknown[]).map((cell) => (within(cell, max) ? cell : null)));
  }
  return rows;
}

/**
 * The matrix of an OSRM `table` answer (`annotations=duration,distance`) for `n` points, or
 * undefined for any other answer (an error code, a table of the wrong size, a missing table).
 */
export function parseOsrmTable(body: unknown, n: number): RoadMatrix | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { code, durations, distances } = body as {
    code?: unknown;
    durations?: unknown;
    distances?: unknown;
  };
  if (code !== 'Ok') return undefined;
  const seconds = tableOf(durations, n, MAX_LEG_SECONDS);
  const metres = tableOf(distances, n, MAX_LEG_METRES);
  if (seconds === undefined || metres === undefined) return undefined;
  return { seconds, metres };
}

/** OSRM's `table` service, car profile, durations and distances between all points. */
export class OsrmTableClient {
  readonly #fetch: HttpFetch;

  constructor(
    private readonly baseUrl: string,
    fetchFn?: HttpFetch,
  ) {
    this.#fetch = fetchFn ?? ((url, init) => fetch(url, init));
  }

  /** The raw answer. @throws Error on an outage, a timeout or a non-2xx answer. */
  async table(points: readonly GeoPoint[], timeoutMs: number): Promise<unknown> {
    const path = points.map((point) => `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`).join(';');
    const url =
      `${this.baseUrl.replace(/\/+$/u, '')}/table/v1/driving/${path}` +
      '?annotations=duration,distance';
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

/** The table client from `OSRM_URL` (http or https), or none (travel times warn once already). */
export function osrmTableFor(env: Record<string, string | undefined>): OsrmTableClient | undefined {
  const url = env.OSRM_URL?.trim();
  if (url === undefined || url === '') return undefined;
  if (!/^https?:\/\/[^\s/?#]+(?::\d+)?(?:\/[^\s?#]*)?$/u.test(url)) return undefined;
  return new OsrmTableClient(url);
}

/**
 * {@link RoadMatrices} over the deployment's OSRM (`OSRM_URL`) and each Market's
 * `dispatch.planner.roadMatrix`, read per call so a panel change applies at once. One circuit
 * breaker per Market (its `routing.circuitBreaker` thresholds); matrices are cached in this
 * process by Market and the ordered points (hashed), for the Market's cache seconds, least
 * recently used first out and bounded by cells. At most the Market's `concurrency` calls wait on
 * OSRM at once, and a call for points already being asked joins that call (Hassan M1).
 */
export class OsrmRoadMatrices implements RoadMatrices {
  readonly #logger = new Logger('RoadMatrices');
  readonly #breakers = new Map<MarketId, CircuitBreaker>();
  readonly #cache = new Map<
    string,
    { readonly matrix: RoadMatrix; readonly expiresAtMs: number; readonly cells: number }
  >();
  #cachedCells = 0;
  readonly #inFlight = new Map<string, Promise<RoadMatrixAnswer>>();
  readonly #running = new Map<MarketId, number>();
  readonly #waiting = new Map<MarketId, (() => void)[]>();

  constructor(
    private readonly markets: { get(marketId: MarketId): MarketConfig },
    private readonly osrm: Pick<OsrmTableClient, 'table'> | undefined,
    private readonly clock: Clock,
  ) {}

  async matrixOf(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: RoutingVehicleType,
  ): Promise<RoadMatrixAnswer> {
    const config = this.markets.get(market.marketId);
    const settings = roadMatrixSettingsOf(config);
    const fallback = (reason: RoadMatrixFallback): RoadMatrixAnswer => ({
      kind: 'fallback',
      reason,
    });
    if (settings.state === 'off') return fallback('off');
    const osrm = this.osrm;
    if (osrm === undefined) return fallback('no-osrm');
    if (vehicle === 'bicycle') return fallback('vehicle');
    if (points.length > Math.min(settings.maxPoints, MAX_ROAD_MATRIX_POINTS)) {
      return fallback('too-many-points');
    }
    if (points.length < 2) {
      // One point or none: nothing to travel, no call needed.
      const zero = points.map(() => points.map(() => 0));
      return { kind: 'road', matrix: { seconds: zero, metres: zero }, cached: true };
    }
    const key = this.#key(market.marketId, points);
    const nowMs = this.clock.now().epochMilliseconds;
    const cached = this.#cache.get(key);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      // Least recently used goes first: a hit moves to the end.
      this.#cache.delete(key);
      this.#cache.set(key, cached);
      return { kind: 'road', matrix: cached.matrix, cached: true };
    }
    if (cached !== undefined) this.#drop(key);
    const joined = this.#inFlight.get(key);
    if (joined !== undefined) return joined;
    const call = this.#limited(market.marketId, settings.concurrency, () =>
      this.#ask(market, config, settings, osrm, points, key),
    ).finally(() => this.#inFlight.delete(key));
    this.#inFlight.set(key, call);
    return call;
  }

  async #ask(
    market: MarketContext,
    config: MarketConfig,
    settings: RoadMatrixSettings,
    osrm: Pick<OsrmTableClient, 'table'>,
    points: readonly GeoPoint[],
    key: string,
  ): Promise<RoadMatrixAnswer> {
    const breaker = this.#breaker(market.marketId, config);
    if (!breaker.tryAcquire()) return { kind: 'fallback', reason: 'breaker-open' };
    let matrix: RoadMatrix | undefined;
    try {
      matrix = parseOsrmTable(await osrm.table(points, settings.timeoutMs), points.length);
    } catch (error) {
      breaker.recordFailure();
      this.#logger.warn({
        msg: 'road matrix unavailable: straight line',
        code: 'routing.osrm-matrix-failed',
        marketId: market.marketId,
        // The name only: a message could carry the request URL, and with it the stops.
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return { kind: 'fallback', reason: 'failed' };
    }
    if (matrix === undefined) {
      // OSRM answered, without a usable table: not an outage.
      breaker.recordNeutral();
      return { kind: 'fallback', reason: 'no-route' };
    }
    breaker.recordSuccess();
    if (settings.cacheSeconds > 0) this.#remember(key, matrix, settings.cacheSeconds);
    return { kind: 'road', matrix, cached: false };
  }

  /** Runs `task` once fewer than `limit` calls of the Market wait on OSRM. */
  async #limited<T>(marketId: MarketId, limit: number, task: () => Promise<T>): Promise<T> {
    while ((this.#running.get(marketId) ?? 0) >= limit) {
      await new Promise<void>((resolve) => {
        const queue = this.#waiting.get(marketId) ?? [];
        queue.push(resolve);
        this.#waiting.set(marketId, queue);
      });
    }
    this.#running.set(marketId, (this.#running.get(marketId) ?? 0) + 1);
    try {
      return await task();
    } finally {
      this.#running.set(marketId, (this.#running.get(marketId) ?? 1) - 1);
      this.#waiting.get(marketId)?.shift()?.();
    }
  }

  #remember(key: string, matrix: RoadMatrix, cacheSeconds: number): void {
    const nowMs = this.clock.now().epochMilliseconds;
    for (const [old, entry] of this.#cache) {
      if (entry.expiresAtMs <= nowMs) this.#drop(old);
    }
    const cells = matrix.seconds.length ** 2;
    if (cells > MAX_CACHED_CELLS) return;
    while (
      this.#cache.size > 0 &&
      (this.#cache.size >= MAX_CACHED_MATRICES || this.#cachedCells + cells > MAX_CACHED_CELLS)
    ) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#drop(oldest);
    }
    this.#cache.set(key, { matrix, expiresAtMs: nowMs + cacheSeconds * 1000, cells });
    this.#cachedCells += cells;
  }

  #drop(key: string): void {
    const entry = this.#cache.get(key);
    if (entry === undefined) return;
    this.#cache.delete(key);
    this.#cachedCells -= entry.cells;
  }

  #key(marketId: MarketId, points: readonly GeoPoint[]): string {
    const text = points.map((point) => `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`).join(';');
    return `${marketId}:table:${createHash('sha256').update(text).digest('base64url')}`;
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

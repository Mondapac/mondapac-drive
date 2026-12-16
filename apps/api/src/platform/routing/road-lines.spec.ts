import { geoPoint, Temporal, type GeoPoint } from '@mondapac-drive/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs, type MarketConfig } from '../market-config/market-config';
import type { HttpFetch } from './google-routes-client';
import {
  MAX_LINE_COORDINATES,
  MAX_ROAD_LINE_POINTS,
  OsrmRoadLines,
  parseOsrmLine,
  straightLine,
  thinned,
} from './road-lines';
import { OsrmClient } from './travel-times';

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const A = geoPoint(-27.46981, 153.02512);
const B = geoPoint(-27.481, 153.02);
const C = geoPoint(-27.5, 153.05);

const osrmAnswer = (coordinates: unknown[][]) => ({
  code: 'Ok',
  routes: [{ geometry: { type: 'LineString', coordinates }, distance: 1, duration: 1 }],
});

interface Call {
  readonly url: string;
}

/** A fetch answering `answer` (or throwing it when it is an Error), recording each URL. */
function fakeFetch(answer: () => unknown, status = 200): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: HttpFetch = (url, init) => {
    calls.push({ url });
    const value = answer();
    if (value === 'hang') {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    }
    if (value instanceof Error) return Promise.reject(value);
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(value),
    });
  };
  return { fetch, calls };
}

describe('parseOsrmLine', () => {
  it('reads the first route as points, [lng, lat] turned around', () => {
    expect(
      parseOsrmLine(
        osrmAnswer([
          [153.0251, -27.4698],
          [153.02, -27.481],
        ]),
      ),
    ).toEqual([geoPoint(-27.4698, 153.0251), geoPoint(-27.481, 153.02)]);
  });

  it.each([
    ['not an object', 'x'],
    ['an error code', { code: 'NoRoute', routes: [] }],
    ['no route', { code: 'Ok', routes: [] }],
    ['a polyline string', { code: 'Ok', routes: [{ geometry: 'abc' }] }],
    ['one point', osrmAnswer([[153, -27]])],
    [
      'a bad pair',
      osrmAnswer([
        [153, -27],
        ['153', -27],
      ]),
    ],
    [
      'out of range',
      osrmAnswer([
        [153, -27],
        [153, -95],
      ]),
    ],
  ])('answers undefined for %s', (_name, body) => {
    expect(parseOsrmLine(body)).toBeUndefined();
  });
});

describe('thinned', () => {
  it('keeps at most `max` points, the first and the last always', () => {
    const many = Array.from({ length: 10_001 }, (_, i) => i);
    const few = thinned(many, MAX_LINE_COORDINATES);
    expect(few).toHaveLength(MAX_LINE_COORDINATES);
    expect(few[0]).toBe(0);
    expect(few[few.length - 1]).toBe(10_000);
    expect(thinned([1, 2, 3], 5)).toEqual([1, 2, 3]);
  });
});

describe.each(TEST_MARKET_IDS)('OsrmRoadLines (%s)', (marketId) => {
  const market = testMarketContext(marketId, 'default');
  const base = configs.get(marketId)!;
  let clock: FixedClock;

  beforeEach(() => {
    clock = new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z'));
  });

  function withPlanner(changes: Partial<MarketConfig['dispatch']['planner']>): MarketConfig {
    return {
      ...base,
      dispatch: { ...base.dispatch, planner: { ...base.dispatch.planner, ...changes } },
    };
  }

  function lines(
    answer: () => unknown,
    options: { status?: number; config?: MarketConfig; osrm?: boolean } = {},
  ) {
    const fake = fakeFetch(answer, options.status);
    const config = options.config ?? base;
    const osrm =
      options.osrm === false ? undefined : new OsrmClient('http://osrm:5000/', 5000, fake.fetch);
    return { roads: new OsrmRoadLines({ get: () => config }, osrm, clock), calls: fake.calls };
  }

  const road = osrmAnswer([
    [153.025123, -27.469812],
    [153.0225, -27.475],
    [153.02, -27.481],
  ]);

  it('draws road lines by default in the Market file, with a timeout and a short cache', () => {
    const planner = base.dispatch.planner;
    expect(planner.roadLines).toBe(true);
    expect(planner.roadLineTimeoutMs).toBeGreaterThan(0);
    expect(planner.roadLineCacheSeconds).toBeGreaterThan(0);
  });

  it("asks OSRM's route service for a car and answers its line, rounded to 4 decimals", async () => {
    const { roads, calls } = lines(() => road);
    const line = await roads.lineThrough(market, [A, B], 'car');
    expect(line).toEqual({
      source: 'road',
      points: [geoPoint(-27.4698, 153.0251), geoPoint(-27.475, 153.0225), B],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'http://osrm:5000/route/v1/driving/153.025100,-27.469800;153.020000,-27.481000' +
        '?overview=full&geometries=geojson&steps=false&alternatives=false',
    );
  });

  it("caches a line by its ordered points for the Market's cache seconds", async () => {
    const { roads, calls } = lines(() => road);
    await roads.lineThrough(market, [A, B], 'van');
    await roads.lineThrough(market, [A, B], 'motorbike');
    expect(calls).toHaveLength(1);
    await roads.lineThrough(market, [B, A], 'car');
    expect(calls).toHaveLength(2);
    clock.advance(Temporal.Duration.from({ seconds: base.dispatch.planner.roadLineCacheSeconds }));
    await roads.lineThrough(market, [A, B], 'car');
    expect(calls).toHaveLength(3);
  });

  it('does not cache with cache seconds 0', async () => {
    const { roads, calls } = lines(() => road, {
      config: withPlanner({ roadLineCacheSeconds: 0 }),
    });
    await roads.lineThrough(market, [A, B], 'car');
    await roads.lineThrough(market, [A, B], 'car');
    expect(calls).toHaveLength(2);
  });

  const straight = { source: 'straight', points: [geoPoint(-27.4698, 153.0251), B, C] };

  it.each([
    ['a bicycle', {}, 'bicycle'],
    ['the setting off', { config: withPlanner({ roadLines: false }) }, 'car'],
    ['no OSRM_URL', { osrm: false }, 'car'],
  ] as const)(
    'draws the straight line for %s, without asking OSRM',
    async (_name, options, vehicle) => {
      const { roads, calls } = lines(() => road, options);
      await expect(roads.lineThrough(market, [A, B, C], vehicle)).resolves.toEqual(straight);
      expect(calls).toHaveLength(0);
    },
  );

  it('draws the straight line past the most points, without asking OSRM', async () => {
    const { roads, calls } = lines(() => road);
    const many: GeoPoint[] = Array.from({ length: MAX_ROAD_LINE_POINTS + 1 }, (_, i) =>
      geoPoint(-27.4 - i * 0.001, 153),
    );
    const line = await roads.lineThrough(market, many, 'car');
    expect(line.source).toBe('straight');
    expect(line.points).toHaveLength(MAX_ROAD_LINE_POINTS + 1);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['an outage', () => new Error('connect ECONNREFUSED'), 200],
    ['a server error', () => ({}), 500],
    ['no route', () => ({ code: 'NoRoute' }), 200],
    ['a malformed answer', () => ({ code: 'Ok', routes: [{ geometry: null }] }), 200],
  ] as const)('falls back to the straight line on %s', async (_name, answer, status) => {
    const { roads } = lines(answer, { status });
    await expect(roads.lineThrough(market, [A, B, C], 'car')).resolves.toEqual(straight);
  });

  it("falls back on the Market's timeout", async () => {
    const { roads } = lines(() => 'hang', { config: withPlanner({ roadLineTimeoutMs: 200 }) });
    await expect(roads.lineThrough(market, [A, B, C], 'car')).resolves.toEqual(straight);
  });

  it('stops asking while the breaker is open, and never caches a fallback', async () => {
    const { roads, calls } = lines(() => new Error('down'));
    const threshold = base.routing!.circuitBreaker.failureThreshold;
    for (let i = 0; i < threshold + 2; i += 1) await roads.lineThrough(market, [A, B], 'car');
    expect(calls).toHaveLength(threshold);
  });

  it('a single point or repeated points draw nothing to ask for', async () => {
    const { roads, calls } = lines(() => road);
    await expect(roads.lineThrough(market, [A, A], 'car')).resolves.toEqual({
      source: 'straight',
      points: [geoPoint(-27.4698, 153.0251)],
    });
    expect(calls).toHaveLength(0);
  });
});

describe('straightLine', () => {
  it('joins the points in order', () => {
    expect(straightLine([A, B]).source).toBe('straight');
  });
});

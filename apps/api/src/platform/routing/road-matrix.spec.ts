import { geoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs, type MarketConfig } from '../market-config/market-config';
import type { HttpFetch } from './google-routes-client';
import {
  MAX_ROAD_MATRIX_POINTS,
  OsrmRoadMatrices,
  OsrmTableClient,
  osrmTableFor,
  parseOsrmTable,
} from './road-matrix';

const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const A = geoPoint(-27.46981, 153.02512);
const B = geoPoint(-27.481, 153.02);
const C = geoPoint(-27.5, 153.05);

const table = (n: number) => ({
  code: 'Ok',
  durations: Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => Math.abs(i - j) * 60),
  ),
  distances: Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => Math.abs(i - j) * 500),
  ),
});

function fakeFetch(answer: () => unknown, status = 200): { fetch: HttpFetch; urls: string[] } {
  const urls: string[] = [];
  const fetch: HttpFetch = (url, init) => {
    urls.push(url);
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
  return { fetch, urls };
}

describe('parseOsrmTable (handoff 83)', () => {
  it('reads durations and distances, a missing road as null', () => {
    const body = table(2);
    body.durations[0]![1] = null as never;
    expect(parseOsrmTable(body, 2)).toEqual({
      seconds: [
        [0, null],
        [60, 0],
      ],
      metres: [
        [0, 500],
        [500, 0],
      ],
    });
  });

  it.each([
    ['an error code', { code: 'NoTable' }],
    ['no distances', { code: 'Ok', durations: [[0]] }],
    ['the wrong size', table(3)],
    ['not an object', 'Ok'],
  ])('refuses %s', (_name, body) => {
    expect(parseOsrmTable(body, 2)).toBeUndefined();
  });
});

describe.each(TEST_MARKET_IDS.map((id) => [id]))('road matrices in %s (handoff 83)', (marketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const base = configs.get(marketId)!;
  const withMatrix = (patch: Partial<MarketConfig['dispatch']['planner']['roadMatrix']>) => {
    const config: MarketConfig = {
      ...base,
      dispatch: {
        ...base.dispatch,
        planner: {
          ...base.dispatch.planner,
          roadMatrix: { ...base.dispatch.planner.roadMatrix, state: 'on', ...patch },
        },
      },
    };
    return { get: () => config };
  };

  function setUp(
    answer: () => unknown,
    patch: Partial<MarketConfig['dispatch']['planner']['roadMatrix']> = {},
    status = 200,
  ) {
    const clock = new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z'));
    const { fetch, urls } = fakeFetch(answer, status);
    const matrices = new OsrmRoadMatrices(
      withMatrix(patch),
      new OsrmTableClient('http://osrm:5000/', fetch),
      clock,
    );
    return { matrices, urls, clock };
  }

  it('asks OSRM table for durations and distances between all points, car profile', async () => {
    const t = setUp(() => table(3));
    const answer = await t.matrices.matrixOf(market, [A, B, C], 'van');
    expect(answer).toEqual({
      kind: 'road',
      cached: false,
      matrix: parseOsrmTable(table(3), 3),
    });
    expect(t.urls).toEqual([
      'http://osrm:5000/table/v1/driving/153.025120,-27.469810;153.020000,-27.481000;' +
        '153.050000,-27.500000?annotations=duration,distance',
    ]);
  });

  it('reuses a matrix for the same points within the cache seconds', async () => {
    const t = setUp(() => table(2), { cacheSeconds: 60 });
    await t.matrices.matrixOf(market, [A, B], 'car');
    expect(await t.matrices.matrixOf(market, [A, B], 'car')).toMatchObject({ cached: true });
    expect(t.urls).toHaveLength(1);
    t.clock.advance(Temporal.Duration.from({ seconds: 61 }));
    await t.matrices.matrixOf(market, [A, B], 'car');
    expect(t.urls).toHaveLength(2);
  });

  it.each([
    ['off', { state: 'off' as const }, 'car' as const, 2, 'off'],
    ['a bicycle', {}, 'bicycle' as const, 2, 'vehicle'],
    ['past maxPoints', { maxPoints: 2 }, 'car' as const, 3, 'too-many-points'],
  ])('falls back without a call when %s', async (_name, patch, vehicle, count, reason) => {
    const t = setUp(() => table(count), patch);
    const answer = await t.matrices.matrixOf(market, [A, B, C].slice(0, count), vehicle);
    expect(answer).toEqual({ kind: 'fallback', reason });
    expect(t.urls).toEqual([]);
  });

  it('falls back without OSRM', async () => {
    const matrices = new OsrmRoadMatrices(
      withMatrix({}),
      undefined,
      new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z')),
    );
    expect(await matrices.matrixOf(market, [A, B], 'car')).toEqual({
      kind: 'fallback',
      reason: 'no-osrm',
    });
  });

  it('falls back on a timeout, an error status or a malformed answer', async () => {
    expect(
      await setUp(() => 'hang', { timeoutMs: 200 }).matrices.matrixOf(market, [A, B], 'car'),
    ).toEqual({ kind: 'fallback', reason: 'failed' });
    expect(await setUp(() => table(2), {}, 500).matrices.matrixOf(market, [A, B], 'car')).toEqual({
      kind: 'fallback',
      reason: 'failed',
    });
    expect(
      await setUp(() => ({ code: 'NoTable' })).matrices.matrixOf(market, [A, B], 'car'),
    ).toEqual({ kind: 'fallback', reason: 'no-route' });
  });

  it('opens the breaker after repeated failures and stops calling', async () => {
    const t = setUp(() => new Error('down'));
    const threshold = (base.routing?.circuitBreaker.failureThreshold ?? 5) + 1;
    for (let i = 0; i < threshold; i += 1) await t.matrices.matrixOf(market, [A, B], 'car');
    const calls = t.urls.length;
    expect(await t.matrices.matrixOf(market, [A, B], 'car')).toEqual({
      kind: 'fallback',
      reason: 'breaker-open',
    });
    expect(t.urls).toHaveLength(calls);
  });

  it('answers one point without a call', async () => {
    const t = setUp(() => table(1));
    expect(await t.matrices.matrixOf(market, [A], 'car')).toMatchObject({ kind: 'road' });
    expect(t.urls).toEqual([]);
  });
});

describe('osrmTableFor', () => {
  it('reads OSRM_URL, http or https only', () => {
    expect(osrmTableFor({ OSRM_URL: 'http://osrm:5000' })).toBeInstanceOf(OsrmTableClient);
    expect(osrmTableFor({})).toBeUndefined();
    expect(osrmTableFor({ OSRM_URL: 'file:///etc' })).toBeUndefined();
  });

  it('never asks more than OSRM serves', () => {
    expect(MAX_ROAD_MATRIX_POINTS).toBe(100);
  });
});

describe('road matrices under load (Hassan M1, M2, L2)', () => {
  const marketId = TEST_MARKET_IDS[0]!;
  const market = testMarketContext(marketId, 'mondapac');
  const base = configs.get(marketId)!;
  const config = (concurrency: number): { get: () => MarketConfig } => {
    const value: MarketConfig = {
      ...base,
      dispatch: {
        ...base.dispatch,
        planner: {
          ...base.dispatch.planner,
          roadMatrix: { ...base.dispatch.planner.roadMatrix, state: 'on', concurrency },
        },
      },
    };
    return { get: () => value };
  };

  it('keeps at most `concurrency` calls on OSRM and joins a call for the same points', async () => {
    let running = 0;
    let most = 0;
    let calls = 0;
    const osrm = {
      table: async (points: readonly unknown[]) => {
        calls += 1;
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return table(points.length);
      },
    };
    const matrices = new OsrmRoadMatrices(
      config(2),
      osrm,
      new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z')),
    );
    const sets = Array.from({ length: 6 }, (_, i) => [A, geoPoint(-27.4, 153 + i * 0.01)]);
    const answers = await Promise.all([
      ...sets.map((points) => matrices.matrixOf(market, points, 'car')),
      matrices.matrixOf(market, sets[0]!, 'car'),
    ]);
    expect(answers.every((answer) => answer.kind === 'road')).toBe(true);
    expect(most).toBe(2);
    expect(calls).toBe(6);
  });

  it('drops a leg longer than a day or 2000 km', () => {
    const body = table(2);
    body.durations[0]![1] = 90_000;
    body.distances[1]![0] = 3_000_000;
    const parsed = parseOsrmTable(body, 2)!;
    expect(parsed.seconds[0]![1]).toBeNull();
    expect(parsed.metres[1]![0]).toBeNull();
  });
});

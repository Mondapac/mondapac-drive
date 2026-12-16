import { geoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { TEST_MARKET_IDS } from '../../../test/support/test-config';
import type { GoogleRoutesClient } from './google-routes-client';
import type { MarketRouting } from './resilient-routing-provider';
import { DEFAULT_ROUTING_CONFIG } from './routing-config';
import { RoutingTravelTimes } from './travel-times';

// Google's route matrix is asked only when the caller's budget takes the elements (package 81:
// dispatch counts them in the database, so the monthly cap holds across processes).

const PICKUP = geoPoint(-27.47, 153.02);
const ORIGINS = [geoPoint(-27.48, 153.02), geoPoint(-27.49, 153.03)];

describe.each(TEST_MARKET_IDS)('RoutingTravelTimes with a paid source (%s)', (marketId) => {
  const market = testMarketContext(marketId, 'default');
  let calls: number;
  let travel: RoutingTravelTimes;

  beforeEach(() => {
    calls = 0;
    const google = {
      matrix: (origins: readonly unknown[]) => {
        calls += 1;
        return Promise.resolve(origins.map(() => [{ distanceMetres: 1000, durationSeconds: 120 }]));
      },
    } as unknown as GoogleRoutesClient;
    const routing: MarketRouting = { config: DEFAULT_ROUTING_CONFIG, road: google };
    travel = new RoutingTravelTimes(
      new Map([[marketId, routing]]),
      undefined,
      new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z')),
    );
  });

  it('asks Google when the budget takes every element of the call', async () => {
    const asked: number[] = [];
    const answer = await travel.secondsTo(market, ORIGINS, PICKUP, 'car', 'google', {
      takeElements: (count) => {
        asked.push(count);
        return Promise.resolve(true);
      },
    });
    expect(answer).toEqual([120, 120]);
    expect(asked).toEqual([2]);
    expect(calls).toBe(1);
  });

  it('asks nothing over the cap, without a budget, or when the budget fails', async () => {
    const refused = await travel.secondsTo(market, ORIGINS, PICKUP, 'car', 'google', {
      takeElements: () => Promise.resolve(false),
    });
    const unbudgeted = await travel.secondsTo(market, ORIGINS, PICKUP, 'car', 'google');
    const failing = await travel.secondsTo(market, ORIGINS, PICKUP, 'car', 'google', {
      takeElements: () => Promise.reject(new Error('database down')),
    });
    expect([refused, unbudgeted, failing]).toEqual([undefined, undefined, undefined]);
    expect(calls).toBe(0);
  });

  it('never takes from the budget for OSRM', async () => {
    let taken = 0;
    const answer = await travel.secondsTo(market, ORIGINS, PICKUP, 'car', 'osrm', {
      takeElements: () => {
        taken += 1;
        return Promise.resolve(true);
      },
    });
    expect(answer).toBeUndefined();
    expect(taken).toBe(0);
  });
});

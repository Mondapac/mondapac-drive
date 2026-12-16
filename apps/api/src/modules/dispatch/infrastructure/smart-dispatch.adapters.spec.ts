import {
  err,
  geoPoint,
  Temporal,
  type MarketContext,
  type MarketId,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { AU, ZZ } from '../../../../test/support/dispatch-markets';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { TravelBudget, TravelTimeMatrix } from '../../../platform/routing';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { RoutingUsageRepository } from '../application/ports';
import { RoutingPickupTravelTimes, routingMonth } from './smart-dispatch.adapters';

// Package 81: the Google monthly cap is taken from dispatch.routing_usage, per Market and
// month (UTC), not counted in the process.

const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const PICKUP = geoPoint(-27.47, 153.02);

/** A usage table in memory with the repository's rule: the sum never passes the cap. */
class MemoryUsage implements RoutingUsageRepository {
  readonly counts = new Map<string, number>();

  take(
    market: MarketContext,
    usage: { month: string; provider: 'google'; elements: number; cap: number },
  ) {
    const key = `${market.marketId}|${usage.month}`;
    const used = this.counts.get(key) ?? 0;
    if (used + usage.elements > usage.cap) return Promise.resolve(false);
    this.counts.set(key, used + usage.elements);
    return Promise.resolve(true);
  }

  used(market: MarketContext, month: string) {
    return Promise.resolve(this.counts.get(`${market.marketId}|${month}`) ?? 0);
  }
}

const runningUnit = {
  run: <T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) => work(),
} as unknown as UnitOfWork;

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('RoutingPickupTravelTimes in %s', (_name, marketId: MarketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const cap = registry.get(marketId).dispatch.smart.eta.googleMonthlyCap;

  /** A matrix that asks the budget as platform routing does, and answers 60 s when it may. */
  function matrixAsking(): TravelTimeMatrix {
    return {
      secondsTo: async (_m, origins, _d, _v, source, budget?: TravelBudget) => {
        if (source !== 'google') return undefined;
        const took = (await budget?.takeElements?.(origins.length)) ?? false;
        return took ? origins.map(() => 60) : undefined;
      },
      straightSeconds: () => 0,
    };
  }

  it('takes the elements from the month’s count up to the Market’s cap, then refuses', async () => {
    const clock = new FixedClock(Temporal.Instant.from('2026-12-31T23:00:00Z'));
    const usage = new MemoryUsage();
    const travel = new RoutingPickupTravelTimes(
      matrixAsking(),
      registry,
      usage,
      runningUnit,
      clock,
    );
    const origins = Array.from({ length: Math.min(cap, 3) }, () => PICKUP);
    usage.counts.set(`${marketId}|2026-12`, cap - origins.length);

    expect(await travel.secondsTo(market, origins, PICKUP, 'car', 'google')).toHaveLength(
      origins.length,
    );
    expect(await usage.used(market, '2026-12')).toBe(cap);
    expect(await travel.secondsTo(market, origins, PICKUP, 'car', 'google')).toBeUndefined();

    // A new month (UTC) starts from nothing.
    clock.set(Temporal.Instant.from('2027-01-01T00:00:00Z'));
    expect(await travel.secondsTo(market, origins, PICKUP, 'car', 'google')).toHaveLength(
      origins.length,
    );
    expect(await usage.used(market, '2027-01')).toBe(origins.length);
  });

  it('refuses when the count cannot be taken (the unit fails)', async () => {
    const failing = {
      run: () => Promise.resolve(err({ code: 'x' })),
    } as unknown as UnitOfWork;
    const travel = new RoutingPickupTravelTimes(
      matrixAsking(),
      registry,
      new MemoryUsage(),
      failing,
      new FixedClock(Temporal.Instant.from('2026-12-16T00:00:00Z')),
    );
    expect(await travel.secondsTo(market, [PICKUP], PICKUP, 'car', 'google')).toBeUndefined();
  });

  it('names the month in UTC', () => {
    expect(routingMonth(Temporal.Instant.from('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });
});

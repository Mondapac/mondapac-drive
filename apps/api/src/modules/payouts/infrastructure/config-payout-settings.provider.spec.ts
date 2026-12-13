import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  testMarketId,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketOverrides } from '../../../platform/market-config/market-overrides';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigPayoutSettingsProvider } from './config-payout-settings.provider';

const NOW = Temporal.Instant.from('2026-12-13T00:00:00Z');

describe('ConfigPayoutSettingsProvider (Hassan M1: pay by the rules at delivery time)', () => {
  it.each([
    ['AU', 'car'],
    ['ZZ', 'van'],
  ])('answers the courier pay in force at the given instant (%s)', (code, vehicle) => {
    const market = testMarketId(code);
    const clock = new FixedClock(NOW);
    const registry = new MarketRegistry(
      loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
    );
    const overrides = new MarketOverrides(clock);
    registry.attachOverrides(overrides);
    const provider = new ConfigPayoutSettingsProvider(registry);
    const perDelivery = (at?: Temporal.Instant) =>
      (provider.get(market, at).earnings.vehicles as Record<string, { perDelivery: number }>)[
        vehicle
      ]!.perDelivery;
    const before = perDelivery();

    overrides.set(market, [
      {
        id: '0193obp0-0000-7000-8000-000000000999',
        section: 'courier-pay',
        values: { [`payouts.earnings.vehicles.${vehicle}.perDelivery`]: before + 100 },
        effectiveFrom: NOW.add({ hours: 1 }),
        decidedAt: NOW,
      },
    ]);
    clock.advance(Temporal.Duration.from({ hours: 2 }));

    expect(perDelivery()).toBe(before + 100);
    expect(perDelivery(NOW.add({ minutes: 59 }))).toBe(before);
  });
});

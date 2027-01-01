import type { MarketId } from '@mondapac-drive/shared-kernel';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import type { IncentiveSettings } from '../../src/modules/incentives/domain/settings';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';

/**
 * The incentives settings of the real AU file (shadow) and the synthetic ZZ market (on, JPY,
 * another time zone), for incentives' tests.
 */
const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

export const incentivesMarkets = {
  settings(marketId: MarketId): IncentiveSettings {
    return registry.get(marketId).incentives;
  },
  timeZone(marketId: MarketId): string {
    return registry.get(marketId).timezone;
  },
  currency(marketId: MarketId): string {
    return registry.get(marketId).settlementCurrency;
  },
};

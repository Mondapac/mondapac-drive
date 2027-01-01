import type { MarketId } from '@mondapac-drive/shared-kernel';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import type { ForecastSettings } from '../../src/modules/forecasting/domain/forecast';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';

/**
 * The forecasting settings of the real AU file (shadow) and the synthetic ZZ market (on, another
 * time zone, a promotion day), for forecasting's tests.
 */
const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

export const forecastingMarkets = {
  settings(marketId: MarketId): ForecastSettings {
    return registry.get(marketId).forecasting;
  },
  timeZone(marketId: MarketId): string {
    return registry.get(marketId).timezone;
  },
};

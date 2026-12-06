import { ConfigAgentsSettingsProvider } from '../../src/modules/agents/infrastructure/config-agents-settings.provider';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, testMarketId } from './test-config';

/**
 * The agent-hub settings of the real AU file (AUD, Australia/Brisbane) and the synthetic ZZ
 * market (JPY with no minor unit, Pacific/Auckland with daylight saving).
 */
export const agentsMarkets = new ConfigAgentsSettingsProvider(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);

export const AU = testMarketId('AU');
export const ZZ = testMarketId('ZZ');

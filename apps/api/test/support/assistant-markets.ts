import { ConfigAssistantSettings } from '../../src/modules/assistant/infrastructure/assistant-adapters';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, testMarketId } from './test-config';

/** The assistant settings of the real AU file and the synthetic ZZ market. */
export const registry = new MarketRegistry(
  loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
);
export const assistantSettings = new ConfigAssistantSettings(registry);

export const AU = testMarketId('AU');
export const ZZ = testMarketId('ZZ');

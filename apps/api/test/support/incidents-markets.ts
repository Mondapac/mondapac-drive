import { ConfigIncidentSettings } from '../../src/modules/incidents/infrastructure/incidents-adapters';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';

/**
 * The incident rules of the real AU file and the synthetic ZZ market (handoff 92): AUD with a
 * 200.00 cap and 50.00 approval threshold, against ZZ's own currency, shorter SLAs and limits.
 */
export const incidentMarkets = new ConfigIncidentSettings(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);

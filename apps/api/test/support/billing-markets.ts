import { ConfigBillingSettingsProvider } from '../../src/modules/billing/infrastructure/config-billing-settings.provider';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, testMarketId } from './test-config';

/**
 * The billing settings of the real AU file and the synthetic ZZ market: AUD with GST and
 * cancellation shares from the assigned status, against ZZ's other tax label, other shares and
 * a cancellation that costs nothing before the courier is assigned.
 */
export const billingMarkets = new ConfigBillingSettingsProvider(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);

export const AU = testMarketId('AU');
export const ZZ = testMarketId('ZZ');

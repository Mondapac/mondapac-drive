import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MerchantApiSettingsProvider } from '../application/ports';
import type { MerchantApiSettings } from '../domain/settings';

/** A Market without a `merchantApi` section: the API is off and nothing else matters. */
const OFF: MerchantApiSettings = Object.freeze({
  enabled: false,
  openSignUp: false,
  defaultRequestsPerMinute: 1,
  maxRequestsPerMinute: 1,
  idempotencyHours: 24,
  defaultPageSize: 25,
  maxPageSize: 100,
  sandbox: false,
  sandboxCourierId: null,
  plugins: Object.freeze({ shopify: false, woocommerce: false }),
  webhookHosts: Object.freeze([]),
});

/**
 * {@link MerchantApiSettingsProvider} over the Market configuration in force (the file's
 * `merchantApi` with Settings > Merchant API changes). Read per use, never cached, so a switch
 * applies at once.
 */
export class ConfigMerchantApiSettingsProvider implements MerchantApiSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): MerchantApiSettings {
    const api = this.markets.get(marketId).merchantApi;
    if (api === undefined) return OFF;
    const sandbox = api.sandbox.allowed && api.sandbox.enabled;
    return Object.freeze({
      enabled: api.enabled,
      openSignUp: api.openSignUp,
      defaultRequestsPerMinute: api.defaultRequestsPerMinute,
      maxRequestsPerMinute: api.maxRequestsPerMinute,
      idempotencyHours: api.idempotencyHours,
      defaultPageSize: api.defaultPageSize,
      maxPageSize: api.maxPageSize,
      sandbox,
      sandboxCourierId: sandbox ? (api.sandbox.courierAccountId ?? null) : null,
      plugins: Object.freeze({ ...api.plugins }),
      webhookHosts: Object.freeze([...api.webhookHosts]),
    });
  }
}

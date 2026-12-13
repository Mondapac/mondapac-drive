import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { BillingSettingsProvider } from '../application/ports';
import type { MarketBillingSettings } from '../domain/settings';

/**
 * {@link BillingSettingsProvider} over the platform's Market configuration: the `billing`
 * section and the core fields (currency, time zone) of `config/markets/<CODE>.json`.
 */
export class ConfigBillingSettingsProvider implements BillingSettingsProvider {
  readonly #settings = new Map<MarketId, MarketBillingSettings>();

  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): MarketBillingSettings {
    const cached = this.#settings.get(marketId);
    if (cached !== undefined) return cached;
    const market = this.markets.get(marketId);
    const settings: MarketBillingSettings = Object.freeze({
      currency: market.defaultCurrency,
      timezone: market.timezone,
      taxLabel: market.billing.taxLabel,
      cancellationFeeBps: Object.freeze({ ...market.billing.cancellationFeeBps }),
    });
    this.#settings.set(marketId, settings);
    return settings;
  }
}

import type { MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PayoutSettingsProvider } from '../application/ports';
import type { MarketPayoutSettings } from '../domain/payout-settings';

/**
 * {@link PayoutSettingsProvider} over the platform's Market configuration: the `payouts` section
 * of `config/markets/<CODE>.json`, validated at start-up, with the Market's settlement currency
 * and time zone.
 */
export class ConfigPayoutSettingsProvider implements PayoutSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  /**
   * Read per use, not cached: the courier pay rules can change at run time (settings section
   * `courier-pay`, two admins), and the registry answers the rules in force.
   */
  get(marketId: MarketId, at?: Temporal.Instant): MarketPayoutSettings {
    const market = at === undefined ? this.markets.get(marketId) : this.markets.getAt(marketId, at);
    return Object.freeze({
      marketId,
      currency: market.settlementCurrency,
      timezone: market.timezone,
      ...market.payouts,
    });
  }
}

import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { AgentsSettings, AgentsSettingsProvider } from '../application/ports';

/**
 * {@link AgentsSettingsProvider} over the platform's Market configuration: the `agents` section
 * of `config/markets/<CODE>.json`, validated at start-up, with the Market's settlement currency
 * and time zone.
 */
export class ConfigAgentsSettingsProvider implements AgentsSettingsProvider {
  readonly #settings = new Map<MarketId, AgentsSettings>();

  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): AgentsSettings {
    const cached = this.#settings.get(marketId);
    if (cached !== undefined) return cached;
    const market = this.markets.get(marketId);
    const settings: AgentsSettings = Object.freeze({
      currency: market.settlementCurrency,
      timeZone: market.timezone,
      ...market.agents,
    });
    this.#settings.set(marketId, settings);
    return settings;
  }
}

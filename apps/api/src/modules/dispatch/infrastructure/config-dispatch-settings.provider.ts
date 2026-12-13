import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { DispatchSettingsProvider } from '../application/ports';
import type { DispatchSettings } from '../domain/dispatch-settings';

/**
 * {@link DispatchSettingsProvider} over the `dispatch` section of `config/markets/<CODE>.json`,
 * validated at start-up by the platform's Market configuration.
 */
export class ConfigDispatchSettingsProvider implements DispatchSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  /** Read per use: the rules in force, with an admin's changes made at run time (package 69). */
  get(marketId: MarketId): DispatchSettings {
    return Object.freeze({ marketId, ...this.markets.get(marketId).dispatch });
  }
}

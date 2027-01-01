import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SafetySettingsProvider } from '../application/ports';
import type { SafetySettings } from '../domain/settings';

/**
 * {@link SafetySettingsProvider} over the platform's Market configuration (the `safety` section
 * with its settings in force), read on every call so an admin's change applies at once.
 */
export class ConfigSafetySettingsProvider implements SafetySettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): SafetySettings {
    const market = this.markets.get(marketId);
    const { safety } = market;
    return {
      timeZone: market.timezone,
      emergency: safety.emergency,
      checkIn: safety.checkIn,
      reports: safety.reports,
      zones: safety.zones,
      longStop: safety.longStop,
      nightDrop: safety.nightDrop,
      positionRetentionHours: safety.positionRetentionHours,
      mailFrom: { address: market.identity.mail.fromAddress, name: market.identity.mail.fromName },
    };
  }
}

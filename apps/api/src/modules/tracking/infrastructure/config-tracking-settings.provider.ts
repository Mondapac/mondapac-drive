import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { TrackingSettingsProvider } from '../application/ports';
import type { TrackingSettings } from '../domain/tracking-settings';

/**
 * {@link TrackingSettingsProvider} over the `tracking` section of `config/markets/<CODE>.json`,
 * validated at start-up by the platform's Market configuration, and the PIN length of the
 * `delivery` section.
 */
export class ConfigTrackingSettingsProvider implements TrackingSettingsProvider {
  readonly #settings = new Map<MarketId, TrackingSettings>();

  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): TrackingSettings {
    const cached = this.#settings.get(marketId);
    if (cached !== undefined) return cached;
    const config = this.markets.get(marketId);
    const settings: TrackingSettings = Object.freeze({
      marketId,
      ...config.tracking,
      // Delivery's section, read only for the tracking page's PIN hint (package 54).
      deliveryPinDigits: config.delivery.proofOfDelivery.pinLength,
      // The recipient page's address, as the SMS links it (package 64: an admin copies a link).
      trackingPageUrl: config.notifications.sms.trackingPageUrl,
    });
    this.#settings.set(marketId, settings);
    return settings;
  }
}

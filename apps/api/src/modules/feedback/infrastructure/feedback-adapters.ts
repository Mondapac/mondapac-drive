import type { CallContext, MarketContext, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ObjectStoreUnavailableError } from '../../../platform/storage/object-store';
import type { DeliveryFeedbackFacts } from '../../delivery/contracts/delivery-feedback-facts.contract';
import type { ResolveTrackingLink } from '../../tracking';
import type {
  DeliveryFactsReader,
  FeedbackConfiguration,
  FeedbackSettingsProvider,
  PhotoBytes,
  TipCheckout,
  TrackingLinks,
} from '../application/ports';
import type { DeliveryFacts } from '../domain/feedback';

/** {@link DeliveryFactsReader} over delivery's ungated feedback contract. */
export class DeliveryFactsAdapter implements DeliveryFactsReader {
  constructor(private readonly facts: DeliveryFeedbackFacts) {}

  async of(market: MarketContext, deliveryId: string): Promise<DeliveryFacts | undefined> {
    const found = await this.facts.of(market, deliveryId);
    return found === undefined ? undefined : { deliveryId, ...found };
  }

  async proofPhoto(
    market: MarketContext,
    deliveryId: string,
  ): Promise<PhotoBytes | undefined | 'unavailable'> {
    try {
      return await this.facts.proofPhoto(market, deliveryId);
    } catch (error) {
      if (error instanceof ObjectStoreUnavailableError) return 'unavailable';
      throw error;
    }
  }
}

/** {@link TrackingLinks} over tracking's `ResolveTrackingLink` (anonymous, the token checked). */
export class TrackingLinksAdapter implements TrackingLinks {
  constructor(private readonly links: ResolveTrackingLink) {}

  async resolve(context: CallContext, token: string): Promise<string | undefined> {
    const result = await this.links.execute(context, { token });
    return result.ok ? result.value.deliveryId : undefined;
  }
}

/** {@link FeedbackSettingsProvider} over the Market configuration (with its settings). */
export class ConfigFeedbackSettings implements FeedbackSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): FeedbackConfiguration {
    const market = this.markets.get(marketId);
    return { settings: market.trackingPage, timeZone: market.timezone };
  }
}

/**
 * {@link TipCheckout} until a payment gateway exists (handoff 105): no Market has one, so the
 * page offers no tip and a request for one answers `feedback.tip-unavailable`. Package 105 binds
 * its gateway's payment link here.
 */
export class NoTipCheckout implements TipCheckout {
  available(): boolean {
    return false;
  }

  start(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

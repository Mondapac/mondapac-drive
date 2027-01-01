import type { GeoPoint, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { MarketSettingsProvider } from '../application/ports';
import type { MarketDeliverySettings } from '../domain/market-settings';
import type { ServiceArea } from '../domain/service-area';

/** The sandbox courier of a Market whose file allows a sandbox and whose setting is on (104). */
function sandboxOf(market: ReturnType<MarketRegistry['get']>): { sandboxCourierId?: string } {
  const sandbox = market.merchantApi?.sandbox;
  if (sandbox?.allowed !== true || !sandbox.enabled || sandbox.courierAccountId === undefined) {
    return {};
  }
  return { sandboxCourierId: sandbox.courierAccountId };
}

/**
 * {@link MarketSettingsProvider} over the platform's Market configuration: the `delivery` and
 * `tax` sections and the conventions of `config/markets/<CODE>.json`, validated at start-up, and
 * the service areas of `config/service-areas/<CODE>.json`.
 */
export class ConfigMarketSettingsProvider implements MarketSettingsProvider {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  /**
   * Read per use, not cached: the registry answers the configuration in force, with settings an
   * admin changed at run time (package 69).
   */
  get(marketId: MarketId, at?: Temporal.Instant): MarketDeliverySettings {
    const market = at === undefined ? this.markets.get(marketId) : this.markets.getAt(marketId, at);
    return Object.freeze({
      marketId,
      currency: market.defaultCurrency,
      timezone: market.timezone,
      pricesIncludeTax: market.pricesIncludeTax,
      taxRateBps: market.tax.defaultRateBps,
      rateCard: market.delivery.rateCard,
      coldChain: market.delivery.coldChain,
      scheduling: market.delivery.scheduling,
      promise: market.delivery.promise,
      proofOfDelivery: market.delivery.proofOfDelivery,
      responseBudget: market.delivery.responseBudget,
      serviceLevel: market.delivery.serviceLevel,
      credit: market.delivery.credit,
      cancellationFeeBps: market.billing.cancellationFeeBps,
      sellers: market.delivery.sellers,
      scanning: market.delivery.scanning,
      quoteTerms: market.delivery.quoteTerms,
      surcharges: market.delivery.surcharges,
      areaHours: market.delivery.areaHours,
      ...sandboxOf(market),
      ...(market.delivery.operatingHours === undefined
        ? {}
        : { operatingHours: market.delivery.operatingHours }),
    });
  }

  areaFor(marketId: MarketId, postcode: string): ServiceArea | undefined {
    return this.areas.areaFor(marketId, postcode);
  }

  areaCovers(marketId: MarketId, code: string, point: GeoPoint): boolean {
    return this.areas.covers(marketId, code, point);
  }
}

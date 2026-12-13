import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { CourierAppSettings, FleetRulesProvider } from '../application/ports';
import type { MarketFleetRules, VehicleClass } from '../domain/fleet-rules';
import { VEHICLE_TYPES, type VehicleType } from '../domain/vehicle';

/**
 * {@link FleetRulesProvider} over the platform's Market configuration: the `fleet` section of
 * `config/markets/<CODE>.json`, validated at start-up, the vehicle types of its delivery rate
 * card (their default capacity and temperatures), and the service areas of
 * `config/service-areas/<CODE>.json`.
 */
export class ConfigFleetRulesProvider implements FleetRulesProvider {
  readonly #rules = new Map<
    MarketId,
    { readonly source: object; readonly rules: MarketFleetRules }
  >();

  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  /**
   * Built per call from the registry, which answers the rules in force: vehicle types and
   * documents can change at run time (settings section `courier-rules`, two admins). The last
   * build is reused while the Market's configuration object is the same.
   */
  get(marketId: MarketId): MarketFleetRules {
    const market = this.markets.get(marketId);
    const cached = this.#rules.get(marketId);
    if (cached !== undefined && cached.source === market) return cached.rules;
    const vehicleClasses: Partial<Record<VehicleType, VehicleClass>> = {};
    for (const type of VEHICLE_TYPES) {
      const rate = market.delivery.rateCard.vehicles[type];
      if (rate === undefined) continue;
      vehicleClasses[type] = Object.freeze({
        maxWeightGrams: rate.maxWeightGrams,
        maxVolumeLitres: rate.maxVolumeLitres,
        temperatures: Object.freeze([...rate.temperatures]),
      });
    }
    const { businessIdDocumentType, vehicleTypes } = market.fleet;
    const rules: MarketFleetRules = Object.freeze({
      marketId,
      vehicleClasses: Object.freeze(vehicleClasses),
      ...(vehicleTypes === undefined
        ? {}
        : { acceptedVehicleTypes: Object.freeze([...vehicleTypes]) }),
      ...(businessIdDocumentType === undefined ? {} : { businessIdDocumentType }),
      documents: market.fleet.documents.map((document) =>
        Object.freeze({
          type: document.type,
          ...(document.employmentTypes ? { employmentTypes: document.employmentTypes } : {}),
          ...(document.vehicleTypes ? { vehicleTypes: document.vehicleTypes } : {}),
          coldChainOnly: document.coldChainOnly,
          perVehicle: document.perVehicle,
          expires: document.expires,
        }),
      ),
    });
    this.#rules.set(marketId, { source: market, rules });
    return rules;
  }

  courierAppSettings(marketId: MarketId): CourierAppSettings {
    const market = this.markets.get(marketId);
    const { chilled, frozen } = market.delivery.coldChain;
    const rules = this.get(marketId);
    return {
      marketId,
      locale: market.defaultLocale,
      currency: market.defaultCurrency,
      distanceUnit: market.fleet.courierApp.distanceUnit,
      supportPhone: market.fleet.courierApp.supportPhone,
      offerAcceptSeconds: market.dispatch.offerTimeoutSeconds,
      coldChain: {
        chilled: { maxCelsius: chilled.maxCelsius },
        frozen: { maxCelsius: frozen.maxCelsius },
      },
      serviceAreas: this.areas
        .areasOf(marketId)
        .filter((area) => area.deliveryEnabled)
        .map(({ code }) => ({ code })),
      // The types a courier may add a vehicle of (the app's vehicle step).
      vehicleClasses: VEHICLE_TYPES.flatMap((type) => {
        const vehicleClass = rules.vehicleClasses[type];
        const accepted =
          rules.acceptedVehicleTypes === undefined || rules.acceptedVehicleTypes.includes(type);
        return vehicleClass === undefined || !accepted ? [] : [{ type, ...vehicleClass }];
      }),
      documents: rules.documents,
      businessIdDocumentType: rules.businessIdDocumentType ?? null,
    };
  }

  hasServiceArea(marketId: MarketId, code: string): boolean {
    return this.areas.areasOf(marketId).some((area) => area.code === code);
  }

  timeZone(marketId: MarketId): string {
    return this.markets.get(marketId).timezone;
  }
}

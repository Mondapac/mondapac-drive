import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { PlannerSettingsProvider } from '../application/planner-ports';
import { VEHICLE_TYPES, type VehicleType } from '../domain/courier';
import type { PlannerSettings, VehicleLimits } from '../domain/route-planning';

/**
 * {@link PlannerSettingsProvider} over `dispatch.planner`, the Market's zone and its rate card's
 * vehicles (what each type carries, the temperatures it keeps), read per use so that a change
 * made at run time (package 69) applies at once.
 */
export class ConfigPlannerSettingsProvider implements PlannerSettingsProvider {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  get(marketId: MarketId): PlannerSettings {
    const config = this.markets.get(marketId);
    const vehicles: Partial<Record<VehicleType, VehicleLimits>> = {};
    for (const type of VEHICLE_TYPES) {
      const rate = config.delivery.rateCard.vehicles[type];
      if (rate === undefined) continue;
      vehicles[type] = {
        maxWeightGrams: rate.maxWeightGrams,
        maxVolumeLitres: rate.maxVolumeLitres,
        temperatures: rate.temperatures,
      };
    }
    return Object.freeze({ timeZone: config.timezone, ...config.dispatch.planner, vehicles });
  }

  serviceAreas(marketId: MarketId): readonly string[] {
    return this.areas.areasOf(marketId).map((area) => area.code);
  }
}

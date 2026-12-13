import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_SERVICE_AREA_CONFIG_DIRS,
  testMarketId,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketOverrides } from '../../../platform/market-config/market-overrides';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { loadServiceAreas } from '../../../platform/market-config/service-area-config';
import { FleetDomainError } from '../domain/errors';
import { capacityFor } from '../domain/vehicle-class';
import type { VehicleType } from '../domain/vehicle';
import { ConfigFleetRulesProvider } from './config-fleet-rules.provider';

const NOW = Temporal.Instant.from('2026-12-13T00:00:00Z');

describe('ConfigFleetRulesProvider with the courier rules settings', () => {
  it.each(['AU', 'ZZ'])(
    'follows a change of vehicle types and documents without a restart (%s)',
    (code) => {
      const market = testMarketId(code);
      const registry = new MarketRegistry(
        loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
      );
      const areas = loadServiceAreas(TEST_SERVICE_AREA_CONFIG_DIRS, TEST_MARKET_IDS);
      const overrides = new MarketOverrides(new FixedClock(NOW));
      registry.attachOverrides(overrides);
      areas.attachOverrides(overrides);
      const provider = new ConfigFleetRulesProvider(registry, areas);

      const before = provider.get(market);
      expect(provider.get(market)).toBe(before);
      expect(before.acceptedVehicleTypes).toBeUndefined();
      const types = Object.keys(before.vehicleClasses) as VehicleType[];
      expect(types.length).toBeGreaterThan(1);
      const [kept, dropped] = types as [VehicleType, VehicleType];
      const defaults = registry.defaults(market);
      const mandatory = defaults.fleet.mandatoryDocuments ?? [];
      const optional = defaults.fleet.documents.find(
        (d) => !mandatory.includes(d.type) && d.type !== defaults.fleet.businessIdDocumentType,
      )!;
      const documents = defaults.fleet.documents.filter((d) => d.type !== optional.type);

      overrides.set(market, [
        {
          id: '0193obp0-0000-7000-8000-000000000777',
          section: 'courier-rules',
          values: { 'fleet.vehicleTypes': [kept], 'fleet.documents': documents },
          effectiveFrom: NOW,
          decidedAt: NOW,
        },
      ]);
      const after = provider.get(market);
      expect(after.acceptedVehicleTypes).toEqual([kept]);
      expect(after.documents.map((document) => document.type)).toEqual(
        documents.map((document) => document.type),
      );
      // A registered vehicle of the dropped type keeps its class (temperatures, capacity).
      expect(after.vehicleClasses[dropped]).toBeDefined();
      expect(() => capacityFor(dropped, {}, after)).toThrow(FleetDomainError);
      expect(capacityFor(kept, {}, after)).toEqual({
        maxWeightGrams: after.vehicleClasses[kept]!.maxWeightGrams,
        maxVolumeLitres: after.vehicleClasses[kept]!.maxVolumeLitres,
      });
      expect(
        provider.courierAppSettings(market).vehicleClasses.map((vehicle) => vehicle.type),
      ).toEqual([kept]);
    },
  );
});

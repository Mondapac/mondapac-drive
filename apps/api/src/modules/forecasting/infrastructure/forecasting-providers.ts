import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliveryReportView } from '../../delivery';
import { ShiftCoverage } from '../../fleet';
import {
  COURIER_TIER_STORE,
  DELIVERY_DEMAND_READS,
  DEMAND_STORE,
  FLEET_COVERAGE,
  FORECASTING_SETTINGS,
  OPEN_SHIFT_REPOSITORY,
  SNAPSHOT_STORE,
} from '../application/ports';
import {
  ConfigForecastingSettings,
  DeliveryDemand,
  FleetShiftCoverage,
} from './forecasting-adapters';
import {
  PrismaCourierTierStore,
  PrismaDemandStore,
  PrismaOpenShiftRepository,
  PrismaSnapshotStore,
} from './prisma-forecasting.stores';

/** Forecasting's adapters; only infrastructure/ reaches the persistence internals. */
export const forecastingProviders: Provider[] = [
  {
    provide: DEMAND_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock) =>
      new PrismaDemandStore(prisma, () => clock.now()),
  },
  {
    provide: SNAPSHOT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaSnapshotStore(prisma),
  },
  {
    provide: COURIER_TIER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCourierTierStore(prisma),
  },
  {
    provide: OPEN_SHIFT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaOpenShiftRepository(prisma),
  },
  {
    provide: FORECASTING_SETTINGS,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigForecastingSettings(markets, areas),
  },
  {
    provide: DELIVERY_DEMAND_READS,
    inject: [DeliveryReportView],
    useFactory: (view: DeliveryReportView) => new DeliveryDemand(view),
  },
  {
    provide: FLEET_COVERAGE,
    inject: [ShiftCoverage],
    useFactory: (coverage: ShiftCoverage) => new FleetShiftCoverage(coverage),
  },
];

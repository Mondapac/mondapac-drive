import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DriverReferralFacts } from '../../agents';
import { DeliveryReportView } from '../../delivery';
import { ShiftCoverage } from '../../fleet';
import { DemandForecastReader } from '../../forecasting';
import { DriverEarnings } from '../../payouts';
import {
  AWARD_STORE,
  CAMPAIGN_REPOSITORY,
  FACT_STORE,
  INCENTIVES_SETTINGS,
  OUTSIDE_READS,
  TIER_STORE,
} from '../application/ports';
import { ConfigIncentivesSettings, FacadeOutsideReads } from './incentives-adapters';
import {
  PrismaAwardStore,
  PrismaCampaignRepository,
  PrismaFactStore,
  PrismaTierStore,
} from './prisma-incentives.stores';

/** Incentives' adapters; only infrastructure/ reaches the persistence internals. */
export const incentivesProviders: Provider[] = [
  {
    provide: CAMPAIGN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCampaignRepository(prisma),
  },
  {
    provide: AWARD_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaAwardStore(prisma),
  },
  {
    provide: FACT_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock) =>
      new PrismaFactStore(prisma, () => clock.now()),
  },
  {
    provide: TIER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaTierStore(prisma),
  },
  {
    provide: INCENTIVES_SETTINGS,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigIncentivesSettings(markets, areas),
  },
  {
    provide: OUTSIDE_READS,
    inject: [
      DeliveryReportView,
      DriverEarnings,
      DriverReferralFacts,
      ShiftCoverage,
      DemandForecastReader,
    ],
    useFactory: (
      deliveries: DeliveryReportView,
      earnings: DriverEarnings,
      referrals: DriverReferralFacts,
      coverage: ShiftCoverage,
      forecast: DemandForecastReader,
    ) => new FacadeOutsideReads(deliveries, earnings, referrals, coverage, forecast),
  },
];

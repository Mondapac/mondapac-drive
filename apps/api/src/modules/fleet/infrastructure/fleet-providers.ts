import { RANKING_READS } from '../application/use-cases/courier-ranking-facts.use-case';
import { PrismaRankingReads } from './prisma-ranking.reads';
import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  ACTIVITY_REPOSITORY,
  COURIER_JOB_REPOSITORY,
  COURIER_MESSAGE_REPOSITORY,
  COURIER_REPOSITORY,
  FLEET_HEALTH_READS,
  FLEET_RULES,
  PERFORMANCE_READS,
  SHIFT_PLAN_REPOSITORY,
} from '../application/ports';
import { PrismaActivityRepository } from './prisma-activity.repository';
import { PrismaCourierMessageRepository } from './prisma-courier-message.repository';
import { PrismaPerformanceReads } from './prisma-performance.reads';
import { PrismaShiftPlanRepository } from './prisma-shift-plan.repository';
import { PrismaFleetHealthReads } from './prisma-fleet-health.reads';
import { ConfigFleetRulesProvider } from './config-fleet-rules.provider';
import { PrismaCourierJobRepository } from './prisma-courier-job.repository';
import { PrismaCourierRepository } from './prisma-courier.repository';

/** The implementations of the fleet ports. Only infrastructure/ reaches the persistence internals. */
export const fleetProviders: Provider[] = [
  {
    provide: COURIER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCourierRepository(prisma),
  },
  {
    provide: COURIER_JOB_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCourierJobRepository(prisma),
  },
  {
    provide: FLEET_HEALTH_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaFleetHealthReads(prisma),
  },
  {
    provide: SHIFT_PLAN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaShiftPlanRepository(prisma),
  },
  {
    provide: RANKING_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaRankingReads(prisma),
  },
  {
    provide: PERFORMANCE_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaPerformanceReads(prisma),
  },
  {
    provide: ACTIVITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaActivityRepository(prisma),
  },
  {
    provide: COURIER_MESSAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCourierMessageRepository(prisma),
  },
  {
    provide: FLEET_RULES,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigFleetRulesProvider(markets, areas),
  },
];

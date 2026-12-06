import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  COURIER_JOB_REPOSITORY,
  COURIER_REPOSITORY,
  FLEET_HEALTH_READS,
  FLEET_RULES,
} from '../application/ports';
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
    provide: FLEET_RULES,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigFleetRulesProvider(markets, areas),
  },
];

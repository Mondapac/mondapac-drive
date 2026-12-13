import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { DeliveryReportView } from '../../delivery';
import { DeliveryCourierCost } from '../../payouts';
import {
  COURIER_COSTS,
  DELIVERY_FACTS,
  REPORT_FACT_STORE,
  REPORT_SETTINGS,
} from '../application/ports';
import { PrismaReportFactStore } from './prisma-report-facts.store';
import {
  ConfigReportSettings,
  DeliveryReportFacts,
  PayoutsCourierCosts,
} from './reporting-adapters';

/** Reporting's adapters; only infrastructure/ reaches the persistence internals. */
export const reportingProviders: Provider[] = [
  {
    provide: REPORT_FACT_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock) =>
      new PrismaReportFactStore(prisma, () => clock.now()),
  },
  {
    provide: REPORT_SETTINGS,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigReportSettings(markets, areas),
  },
  {
    provide: DELIVERY_FACTS,
    inject: [DeliveryReportView],
    useFactory: (view: DeliveryReportView) => new DeliveryReportFacts(view),
  },
  {
    provide: COURIER_COSTS,
    inject: [DeliveryCourierCost],
    useFactory: (cost: DeliveryCourierCost) => new PayoutsCourierCosts(cost),
  },
];

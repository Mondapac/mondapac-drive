import type { Provider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import { PLANNER_READS, PLANNER_SETTINGS, ROUTE_REPOSITORY } from '../application/planner-ports';
import { ConfigPlannerSettingsProvider } from './config-planner-settings.provider';
import { PrismaPlannerReads, PrismaRouteRepository } from './prisma-route.repository';
import {
  COURIER_ACCOUNTS,
  COURIER_AVAILABILITY,
  COURIER_PROXIMITY,
  DELIVERY_FACTS,
  DISPATCH_BOARD_READS,
  DISPATCH_HEALTH_READS,
  DISPATCH_JOB_REPOSITORY,
  DISPATCH_SETTINGS,
  OFFER_EARNINGS,
} from '../application/ports';
import { DeliveryDispatchView } from '../../delivery';
import { FleetDirectory } from '../../fleet';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { EarningsQuote } from '../../payouts';
import { CourierPositions } from '../../tracking/contracts/courier-positions.contract';
import { ConfigDispatchSettingsProvider } from './config-dispatch-settings.provider';
import { DeliveryDispatchFacts } from './delivery-dispatch-facts';
import { FleetCourierAvailability } from './fleet-courier-availability';
import { IdentityCourierAccounts } from './identity-courier-accounts';
import { PayoutsOfferEarnings } from './payouts-offer-earnings';
import { PrismaDispatchBoardReads } from './prisma-dispatch-board.reads';
import { PrismaDispatchHealthReads } from './prisma-dispatch-health.reads';
import { PrismaDispatchJobRepository } from './prisma-dispatch-job.repository';
import { TrackingCourierProximity } from './tracking-courier-proximity';

/** The implementations of the dispatch ports. Only infrastructure/ reaches the persistence internals. */
export const dispatchProviders: Provider[] = [
  {
    provide: DISPATCH_JOB_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDispatchJobRepository(prisma),
  },
  {
    provide: DISPATCH_HEALTH_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDispatchHealthReads(prisma),
  },
  {
    provide: DISPATCH_BOARD_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDispatchBoardReads(prisma),
  },
  {
    provide: DISPATCH_SETTINGS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry) => new ConfigDispatchSettingsProvider(markets),
  },
  {
    provide: COURIER_AVAILABILITY,
    inject: [FleetDirectory, MarketRegistry],
    useFactory: (fleet: FleetDirectory, markets: MarketRegistry) =>
      new FleetCourierAvailability(fleet, markets),
  },
  {
    provide: COURIER_PROXIMITY,
    inject: [CourierPositions],
    useFactory: (positions: CourierPositions) => new TrackingCourierProximity(positions),
  },
  {
    provide: COURIER_ACCOUNTS,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade) => new IdentityCourierAccounts(identity),
  },
  {
    provide: DELIVERY_FACTS,
    inject: [DeliveryDispatchView],
    useFactory: (view: DeliveryDispatchView) => new DeliveryDispatchFacts(view),
  },
  {
    provide: ROUTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaRouteRepository(prisma),
  },
  {
    provide: PLANNER_READS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaPlannerReads(prisma),
  },
  {
    provide: PLANNER_SETTINGS,
    inject: [MarketRegistry, ServiceAreaDirectory],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaDirectory) =>
      new ConfigPlannerSettingsProvider(markets, areas),
  },
  {
    provide: OFFER_EARNINGS,
    inject: [EarningsQuote],
    useFactory: (quote: EarningsQuote) => new PayoutsOfferEarnings(quote),
  },
];

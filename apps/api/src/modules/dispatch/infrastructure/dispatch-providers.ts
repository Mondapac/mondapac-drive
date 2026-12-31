import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import {
  MAP_LINES,
  PLANNER_READS,
  PLANNER_SETTINGS,
  ROUTE_REPOSITORY,
} from '../application/planner-ports';
import { ConfigPlannerSettingsProvider } from './config-planner-settings.provider';
import { PrismaPlannerReads, PrismaRouteRepository } from './prisma-route.repository';
import {
  COURIER_ACCOUNTS,
  COURIER_AVAILABILITY,
  COURIER_EMPLOYMENT,
  COURIER_PROXIMITY,
  DELIVERY_FACTS,
  DISPATCH_BOARD_READS,
  DISPATCH_HEALTH_READS,
  DISPATCH_JOB_REPOSITORY,
  DISPATCH_SETTINGS,
  OFFER_EARNINGS,
  COURIER_RANKING,
  PICKUP_TRAVEL_TIMES,
  DISPATCH_PAUSES,
  COURIER_HOLDS,
  SMART_DISPATCH_METRICS,
  ROUTING_USAGE,
  type RoutingUsageRepository,
} from '../application/ports';
import { MetricsRegistry } from '../../../platform/metrics/metrics-registry';
import {
  ROAD_LINES,
  TRAVEL_TIME_MATRIX,
  type RoadLines,
  type TravelTimeMatrix,
} from '../../../platform/routing';
import { CourierRankingFacts } from '../../fleet';
import {
  FleetCourierRanking,
  RegistrySmartDispatchMetrics,
  RoutingPickupTravelTimes,
} from './smart-dispatch.adapters';
import {
  PrismaCourierHoldRepository,
  PrismaDispatchPauseRepository,
  PrismaRoutingUsageRepository,
} from './prisma-smart-dispatch.repositories';
import { DeliveryDispatchView } from '../../delivery';
import { FleetDirectory } from '../../fleet';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { EarningsQuote } from '../../payouts';
import { CourierPositions } from '../../tracking/contracts/courier-positions.contract';
import { ConfigDispatchSettingsProvider } from './config-dispatch-settings.provider';
import { DeliveryDispatchFacts } from './delivery-dispatch-facts';
import { FleetCourierAvailability, FleetCourierEmployment } from './fleet-courier-availability';
import { IdentityCourierAccounts } from './identity-courier-accounts';
import { PayoutsOfferEarnings } from './payouts-offer-earnings';
import { PrismaDispatchBoardReads } from './prisma-dispatch-board.reads';
import { PrismaDispatchHealthReads } from './prisma-dispatch-health.reads';
import { PrismaDispatchJobRepository } from './prisma-dispatch-job.repository';
import { TrackingCourierProximity } from './tracking-courier-proximity';
import { SafetyCourierRules } from './safety-courier-rules';
import { ReadDispatchSafety } from '../../safety';
import { COURIER_SAFETY_RULES } from '../application/courier-safety';
import {
  COURIER_LOCATOR,
  ETA_WATCH_METRICS,
  ETA_WATCH_REPOSITORY,
} from '../application/use-cases/rescue-ports';
import {
  PrismaEtaWatchRepository,
  RegistryEtaWatchMetrics,
  TrackingCourierLocator,
} from './prisma-eta-watch.repository';

/** The implementations of the dispatch ports. Only infrastructure/ reaches the persistence internals. */
export const dispatchProviders: Provider[] = [
  // The planner map's road lines (package 81): platform routing's OSRM lines, as they are.
  { provide: MAP_LINES, inject: [ROAD_LINES], useFactory: (lines: RoadLines) => lines },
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
    provide: COURIER_EMPLOYMENT,
    inject: [FleetDirectory],
    useFactory: (fleet: FleetDirectory) => new FleetCourierEmployment(fleet),
  },
  {
    // Package 91: unsafe zones and couriers' avoided places in automatic dispatch.
    provide: COURIER_SAFETY_RULES,
    inject: [ReadDispatchSafety],
    useFactory: (read: ReadDispatchSafety) => new SafetyCourierRules(read),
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
    provide: COURIER_RANKING,
    inject: [CourierRankingFacts],
    useFactory: (facts: CourierRankingFacts) => new FleetCourierRanking(facts),
  },
  {
    provide: ROUTING_USAGE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaRoutingUsageRepository(prisma),
  },
  {
    provide: PICKUP_TRAVEL_TIMES,
    inject: [TRAVEL_TIME_MATRIX, MarketRegistry, ROUTING_USAGE, UNIT_OF_WORK, CLOCK],
    useFactory: (
      matrix: TravelTimeMatrix,
      markets: MarketRegistry,
      usage: RoutingUsageRepository,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new RoutingPickupTravelTimes(matrix, markets, usage, unitOfWork, clock),
  },
  {
    provide: DISPATCH_PAUSES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaDispatchPauseRepository(prisma),
  },
  {
    provide: COURIER_HOLDS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaCourierHoldRepository(prisma),
  },
  {
    provide: SMART_DISPATCH_METRICS,
    inject: [MetricsRegistry],
    useFactory: (registry: MetricsRegistry) => new RegistrySmartDispatchMetrics(registry),
  },
  {
    provide: OFFER_EARNINGS,
    inject: [EarningsQuote],
    useFactory: (quote: EarningsQuote) => new PayoutsOfferEarnings(quote),
  },
  // The delay watch and rescue (handoff 96).
  {
    provide: ETA_WATCH_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => new PrismaEtaWatchRepository(prisma),
  },
  {
    provide: COURIER_LOCATOR,
    inject: [CourierPositions],
    useFactory: (positions: CourierPositions) => new TrackingCourierLocator(positions),
  },
  {
    provide: ETA_WATCH_METRICS,
    inject: [MetricsRegistry],
    useFactory: (registry: MetricsRegistry) => new RegistryEtaWatchMetrics(registry),
  },
];

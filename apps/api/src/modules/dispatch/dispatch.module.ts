import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import { FleetModule } from '../fleet';
import { IdentityModule } from '../identity';
import { PayoutsModule } from '../payouts';
import { TrackingModule } from '../tracking';
import { JobAdvancer } from './application/job-advancer';
import { SmartRanking } from './application/smart-ranking';
import {
  ConfirmSuggestion,
  DeclineDirectAssignment,
  PauseAutomation,
  ResumeAutomation,
  SetCourierManualOnly,
  SetDeliveryManualOnly,
  ViewDirectAssignment,
  type SmartDispatchDependencies,
} from './application/use-cases/smart-dispatch.use-case';
import {
  CourierAssignmentsController,
  SmartDispatchController,
} from './presentation/smart-dispatch.controller';
import {
  COURIER_ACCOUNTS,
  COURIER_EMPLOYMENT,
  COURIER_AVAILABILITY,
  COURIER_PROXIMITY,
  DELIVERY_FACTS,
  DISPATCH_BOARD_READS,
  DISPATCH_HEALTH_READS,
  DISPATCH_JOB_REPOSITORY,
  DISPATCH_SETTINGS,
  OFFER_EARNINGS,
  DISPATCH_PAUSES,
  SMART_DISPATCH_METRICS,
  COURIER_HOLDS,
  type CourierHoldRepository,
  type DispatchPauseRepository,
  type SmartDispatchMetrics,
  type CourierAccounts,
  type CourierEmployment,
  type CourierAvailability,
  type CourierProximity,
  type DeliveryFacts,
  type DispatchBoardReads,
  type DispatchHealthReads,
  type DispatchJobRepository,
  type DispatchSettingsProvider,
  type OfferEarnings,
} from './application/ports';
import { AdvanceDispatchJobs } from './application/use-cases/advance-dispatch-jobs.use-case';
import { AnswerOffer } from './application/use-cases/answer-offer.use-case';
import { AssignCourier } from './application/use-cases/assign-courier.use-case';
import { CancelDispatchJob } from './application/use-cases/cancel-dispatch-job.use-case';
import { ReleaseReadyJob } from './application/use-cases/release-ready-job.use-case';
import { readySubscriptions } from './presentation/subscribers/ready.subscriptions';
import { FollowDeliveryStatus } from './application/use-cases/follow-delivery-status.use-case';
import { OpenDispatchJob } from './application/use-cases/open-dispatch-job.use-case';
import { RestartOffering } from './application/use-cases/restart-offering.use-case';
import { ViewCurrentOffer } from './application/use-cases/view-current-offer.use-case';
import { ViewDispatchJob } from './application/use-cases/view-dispatch-job.use-case';
import { DISPATCH_PERMISSIONS } from './contracts/permissions';
import { DISPATCH_AUDIT_ACTIONS } from './domain/audit-actions';
import { DISPATCH_EVENTS } from './domain/events/dispatch-events';
import { dispatchProviders } from './infrastructure/dispatch-providers';
import { plannerRoadMatrixProviders } from './infrastructure/planner-road-matrix.providers';
import { rescueProviders } from './infrastructure/rescue.providers';
import { orderTogetherProviders } from './infrastructure/order-together.providers';
import { RescueController } from './presentation/rescue.controller';
import { CourierOffersController, DispatcherController } from './presentation/dispatch.controller';
import { DispatchBoardController } from './presentation/dispatch-board.controller';
import { SuggestCouriers } from './application/use-cases/suggest-couriers.use-case';
import { ViewDispatchBoard } from './application/use-cases/view-dispatch-board.use-case';
import { advanceDispatchJobsJob } from './presentation/jobs/advance-dispatch-jobs.job';
import { reportDispatchMetricsJob } from './presentation/jobs/report-dispatch-metrics.job';
import { ReadDispatchHealth } from './application/use-cases/read-dispatch-health.use-case';
import { MetricsRegistry } from '../../platform/metrics/metrics-registry';
import { deliverySubscriptions } from './presentation/subscribers/delivery.subscriptions';
import { routeSubscriptions } from './presentation/subscribers/route.subscriptions';
import { settleCutOffRoutesJob } from './presentation/jobs/settle-cut-off-routes.job';
import { CourierRouteController, PlannerController } from './presentation/planner.controller';
import {
  MAP_LINES,
  type MapLines,
  PLANNER_MATRICES,
  PLANNER_METRICS,
  PLANNER_READS,
  PLANNER_SETTINGS,
  type PlannerMatrices,
  type PlannerMetrics,
  ROUTE_REPOSITORY,
  type PlannerReads,
  type PlannerSettingsProvider,
  type RouteRepository,
} from './application/planner-ports';
import type { PlannerDependencies } from './application/route-planning';
import {
  AssignRouteCourier,
  AutoPlanWindow,
  CreateRoute,
  DeleteRoute,
  MoveStop,
  ReleaseRoute,
  SetRouteLock,
  ViewPlannerDay,
  ViewRouteLine,
  type RouteLineDependencies,
} from './application/use-cases/planner.use-case';
import {
  FollowRouteStop,
  SettleCutOffRoutes,
  ViewMyRoute,
} from './application/use-cases/route-lifecycle.use-case';

/** Smart dispatch's dependencies, built once (handoff 80). */
const SMART_DISPATCH_DEPENDENCIES = Symbol('SmartDispatchDependencies');

/** Each smart dispatch use case over the shared dependencies. */
const smartDispatchUseCases = [
  PauseAutomation,
  ResumeAutomation,
  SetDeliveryManualOnly,
  SetCourierManualOnly,
  ConfirmSuggestion,
  DeclineDirectAssignment,
  ViewDirectAssignment,
].map((useCase) => ({
  provide: useCase,
  inject: [USE_CASE_GATE, SMART_DISPATCH_DEPENDENCIES],
  useFactory: (gate: UseCaseGate, deps: SmartDispatchDependencies) => new useCase(gate, deps),
}));

/** The planner's dependencies, built once (handoff 65). */
const PLANNER_DEPENDENCIES = Symbol('PlannerDependencies');

/** Each planner use case over the shared dependencies. */
const plannerUseCases = [
  ViewPlannerDay,
  AutoPlanWindow,
  CreateRoute,
  MoveStop,
  AssignRouteCourier,
  ReleaseRoute,
  DeleteRoute,
  SetRouteLock,
  FollowRouteStop,
  SettleCutOffRoutes,
  ViewMyRoute,
].map((useCase) => ({
  provide: useCase,
  inject: [USE_CASE_GATE, PLANNER_DEPENDENCIES],
  useFactory: (gate: UseCaseGate, deps: PlannerDependencies) => new useCase(gate, deps),
}));

/**
 * Dispatch: finds a courier for each delivery. A job opens from the delivery's booking event;
 * offers go out in waves to the nearest couriers who can carry the parcel, lapse after the
 * Market's accept timeout, and after the last round the job waits for a dispatcher, who may
 * also assign or reassign by hand. Couriers come from fleet (who may take work) and tracking
 * (who is near). Every entry goes through a use case behind the UseCaseGate: a courier sees and
 * answers its own offers, dispatchers view, assign and restart jobs (audited), and the delivery
 * events and the sweep run as the system.
 */
@Module({
  imports: [DeliveryModule, FleetModule, TrackingModule, IdentityModule, PayoutsModule],
  controllers: [
    CourierOffersController,
    DispatcherController,
    DispatchBoardController,
    PlannerController,
    CourierRouteController,
    SmartDispatchController,
    CourierAssignmentsController,
    RescueController,
  ],
  providers: [
    JobAdvancer,
    SmartRanking,
    {
      provide: SMART_DISPATCH_DEPENDENCIES,
      inject: [
        DISPATCH_JOB_REPOSITORY,
        DISPATCH_PAUSES,
        COURIER_HOLDS,
        DISPATCH_SETTINGS,
        COURIER_ACCOUNTS,
        COURIER_EMPLOYMENT,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        jobs: DispatchJobRepository,
        pauses: DispatchPauseRepository,
        holds: CourierHoldRepository,
        settings: DispatchSettingsProvider,
        couriers: CourierAccounts,
        employment: CourierEmployment,
        outbox: OutboxWriter,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ): SmartDispatchDependencies => ({
        jobs,
        pauses,
        holds,
        settings,
        couriers,
        employment,
        outbox,
        audit,
        unitOfWork,
        ids,
        clock,
      }),
    },
    ...smartDispatchUseCases,
    {
      provide: PLANNER_DEPENDENCIES,
      inject: [
        ROUTE_REPOSITORY,
        DISPATCH_JOB_REPOSITORY,
        PLANNER_READS,
        PLANNER_SETTINGS,
        COURIER_ACCOUNTS,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
        PLANNER_MATRICES,
        PLANNER_METRICS,
      ],
      useFactory: (
        routes: RouteRepository,
        jobs: DispatchJobRepository,
        reads: PlannerReads,
        settings: PlannerSettingsProvider,
        couriers: CourierAccounts,
        outbox: OutboxWriter,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
        matrices: PlannerMatrices,
        metrics: PlannerMetrics,
      ): PlannerDependencies => ({
        routes,
        jobs,
        reads,
        settings,
        couriers,
        outbox,
        audit,
        unitOfWork,
        ids,
        clock,
        matrices,
        metrics,
      }),
    },
    ...plannerUseCases,
    {
      provide: ViewRouteLine,
      inject: [USE_CASE_GATE, ROUTE_REPOSITORY, MAP_LINES, UNIT_OF_WORK],
      useFactory: (
        gate: UseCaseGate,
        routes: RouteRepository,
        lines: MapLines,
        unitOfWork: UnitOfWork,
      ) => new ViewRouteLine(gate, { routes, lines, unitOfWork } satisfies RouteLineDependencies),
    },
    ...dispatchProviders,
    ...plannerRoadMatrixProviders,
    ...rescueProviders,
    // Package 102: the parts of a multi-seller order go to one courier.
    ...orderTogetherProviders,
    registerPermissions('dispatch', DISPATCH_PERMISSIONS),
    registerAuditActions('dispatch', DISPATCH_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('dispatch'),
    PersistenceModule.auditWriterFor('dispatch'),
    registerEvents('dispatch', DISPATCH_EVENTS),
    {
      provide: OpenDispatchJob,
      inject: [
        USE_CASE_GATE,
        DISPATCH_JOB_REPOSITORY,
        DELIVERY_FACTS,
        DISPATCH_SETTINGS,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
        JobAdvancer,
      ],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        facts: DeliveryFacts,
        settings: DispatchSettingsProvider,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
        advancer: JobAdvancer,
      ) => new OpenDispatchJob(gate, { jobs, facts, settings, unitOfWork, ids, clock, advancer }),
    },
    {
      provide: AdvanceDispatchJobs,
      inject: [
        USE_CASE_GATE,
        DISPATCH_JOB_REPOSITORY,
        UNIT_OF_WORK,
        CLOCK,
        JobAdvancer,
        DISPATCH_SETTINGS,
        DISPATCH_PAUSES,
        AUDIT_WRITER,
        SMART_DISPATCH_METRICS,
      ],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        unitOfWork: UnitOfWork,
        clock: Clock,
        advancer: JobAdvancer,
        settings: DispatchSettingsProvider,
        pauses: DispatchPauseRepository,
        audit: AuditWriter,
        metrics: SmartDispatchMetrics,
      ) =>
        new AdvanceDispatchJobs(gate, {
          jobs,
          unitOfWork,
          clock,
          advancer,
          settings,
          pauses,
          audit,
          metrics,
        }),
    },
    {
      provide: FollowDeliveryStatus,
      inject: [
        USE_CASE_GATE,
        DISPATCH_JOB_REPOSITORY,
        DELIVERY_FACTS,
        DISPATCH_SETTINGS,
        OUTBOX_WRITER,
        UNIT_OF_WORK,
        CLOCK,
        JobAdvancer,
      ],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        facts: DeliveryFacts,
        settings: DispatchSettingsProvider,
        outbox: OutboxWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
        advancer: JobAdvancer,
      ) =>
        new FollowDeliveryStatus(gate, {
          jobs,
          facts,
          settings,
          outbox,
          unitOfWork,
          clock,
          advancer,
        }),
    },
    {
      provide: CancelDispatchJob,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, OUTBOX_WRITER, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        outbox: OutboxWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new CancelDispatchJob(gate, { jobs, outbox, unitOfWork, clock }),
    },
    {
      provide: ReleaseReadyJob,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, UNIT_OF_WORK, CLOCK, JobAdvancer],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        unitOfWork: UnitOfWork,
        clock: Clock,
        advancer: JobAdvancer,
      ) => new ReleaseReadyJob(gate, { jobs, unitOfWork, clock, advancer }),
    },
    {
      provide: ViewCurrentOffer,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, OFFER_EARNINGS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        earnings: OfferEarnings,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ViewCurrentOffer(gate, { jobs, earnings, unitOfWork, clock }),
    },
    {
      provide: AnswerOffer,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, OUTBOX_WRITER, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        outbox: OutboxWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new AnswerOffer(gate, { jobs, outbox, unitOfWork, clock }),
    },
    {
      provide: ViewDispatchJob,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, jobs: DispatchJobRepository, unitOfWork: UnitOfWork) =>
        new ViewDispatchJob(gate, { jobs, unitOfWork }),
    },
    {
      provide: AssignCourier,
      inject: [
        USE_CASE_GATE,
        DISPATCH_JOB_REPOSITORY,
        COURIER_ACCOUNTS,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        UNIT_OF_WORK,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        couriers: CourierAccounts,
        outbox: OutboxWriter,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new AssignCourier(gate, { jobs, couriers, outbox, audit, unitOfWork, clock }),
    },
    {
      provide: RestartOffering,
      inject: [USE_CASE_GATE, DISPATCH_JOB_REPOSITORY, AUDIT_WRITER, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new RestartOffering(gate, { jobs, audit, unitOfWork, clock }),
    },
    {
      provide: ReadDispatchHealth,
      inject: [USE_CASE_GATE, DISPATCH_HEALTH_READS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        reads: DispatchHealthReads,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ReadDispatchHealth(gate, { reads, unitOfWork, clock }),
    },
    {
      provide: ViewDispatchBoard,
      inject: [
        USE_CASE_GATE,
        DISPATCH_BOARD_READS,
        DISPATCH_SETTINGS,
        DISPATCH_PAUSES,
        COURIER_HOLDS,
        UNIT_OF_WORK,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        reads: DispatchBoardReads,
        settings: DispatchSettingsProvider,
        pauses: DispatchPauseRepository,
        holds: CourierHoldRepository,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ViewDispatchBoard(gate, { reads, settings, pauses, holds, unitOfWork, clock }),
    },
    {
      provide: SuggestCouriers,
      inject: [
        USE_CASE_GATE,
        DISPATCH_JOB_REPOSITORY,
        COURIER_AVAILABILITY,
        COURIER_PROXIMITY,
        DISPATCH_SETTINGS,
        UNIT_OF_WORK,
      ],
      useFactory: (
        gate: UseCaseGate,
        jobs: DispatchJobRepository,
        availability: CourierAvailability,
        proximity: CourierProximity,
        settings: DispatchSettingsProvider,
        unitOfWork: UnitOfWork,
      ) => new SuggestCouriers(gate, { jobs, availability, proximity, settings, unitOfWork }),
    },
    registerJobsFrom(
      'dispatch',
      [AdvanceDispatchJobs, ReadDispatchHealth, MetricsRegistry, SettleCutOffRoutes],
      (
        advance: AdvanceDispatchJobs,
        health: ReadDispatchHealth,
        metrics: MetricsRegistry,
        settle: SettleCutOffRoutes,
      ) => [
        advanceDispatchJobsJob(advance),
        reportDispatchMetricsJob(health, metrics),
        settleCutOffRoutesJob(settle),
      ],
    ),
    registerSubscriptionsFrom(
      'dispatch',
      [OpenDispatchJob, FollowDeliveryStatus, CancelDispatchJob],
      deliverySubscriptions,
    ),
    registerSubscriptionsFrom('dispatch', [FollowRouteStop], routeSubscriptions),
    registerSubscriptionsFrom('dispatch', [ReleaseReadyJob], readySubscriptions),
  ],
})
export class DispatchModule {}

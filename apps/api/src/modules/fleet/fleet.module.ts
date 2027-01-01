import { Module, type FactoryProvider } from '@nestjs/common';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { OBJECT_STORE, type ObjectStore } from '../../platform/storage/object-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { CourierChanges } from './application/courier-changes';
import type { FleetDependencies } from './application/fleet-dependencies';
import type { PlanningDependencies } from './application/planning-dependencies';
import {
  ACTIVITY_REPOSITORY,
  COURIER_JOB_REPOSITORY,
  COURIER_MESSAGE_REPOSITORY,
  COURIER_REPOSITORY,
  FLEET_HEALTH_READS,
  FLEET_RULES,
  PERFORMANCE_READS,
  SHIFT_PLAN_REPOSITORY,
  type ActivityRepository,
  type CourierJobRepository,
  type CourierMessageRepository,
  type CourierRepository,
  type FleetHealthReads,
  type FleetRulesProvider,
  type PerformanceReads,
  type ShiftPlanRepository,
} from './application/ports';
import {
  ListCourierMessages,
  ListOwnMessages,
  SendCourierMessage,
} from './application/use-cases/courier-actions.use-case';
import { ViewCourierPerformance } from './application/use-cases/courier-performance.use-case';
import {
  CopyShiftPlanWeek,
  PublishShiftPlanWeek,
  RemovePlannedShift,
  SetPlannedShift,
  ViewOwnShiftPlan,
  ViewShiftPlanWeek,
} from './application/use-cases/shift-plans.use-case';
import {
  PurgeFleetActivity,
  RecordDeliveryBooked,
  RecordDeliveryProgress,
  RecordOfferEvent,
  type ActivityDependencies,
} from './application/use-cases/track-activity.use-case';
import { AdminPlanningController } from './presentation/admin-planning.controller';
import { purgeActivityJob } from './presentation/jobs/purge-activity.job';
import { activitySubscriptions } from './presentation/subscribers/activity.subscriptions';
import {
  AddOwnVehicle,
  ApplyAsCourier,
  ChangeOwnShift,
  DeactivateOwnVehicle,
  DownloadOwnDocument,
  SubmitOwnDocument,
  ViewCourierAppSettings,
  ViewOwnCourierProfile,
} from './application/use-cases/courier-profile.use-case';
import { FleetDirectory } from './application/use-cases/find-eligible-couriers.use-case';
import { CourierRankingFacts } from './application/use-cases/courier-ranking-facts.use-case';
import { ShiftCoverage } from './application/use-cases/shift-coverage.use-case';
import { FollowDelivery } from './application/use-cases/follow-delivery.use-case';
import {
  ApproveCourier,
  ForceCourierOffline,
  ListCouriers,
  OffboardCourier,
  ReinstateCourier,
  SetCourierTaxRegistration,
  SuspendCourier,
  ViewCourier,
} from './application/use-cases/operator-couriers.use-case';
import {
  DownloadCourierDocument,
  ListExpiringDocuments,
  RejectCourierDocument,
  RevokeCourierDocument,
  VerifyCourierDocument,
} from './application/use-cases/operator-documents.use-case';
import {
  DeactivateCourierVehicle,
  ListVehicles,
  SetVehicleCapacity,
} from './application/use-cases/operator-vehicles.use-case';
import { SweepDocumentFiles } from './application/use-cases/sweep-document-files.use-case';
import { FLEET_PERMISSIONS } from './contracts/permissions';
import { FLEET_AUDIT_ACTIONS } from './domain/audit-actions';
import { FLEET_EVENTS } from './domain/events';
import { fleetProviders } from './infrastructure/fleet-providers';
import { AdminFleetController } from './presentation/admin-fleet.controller';
import { CourierFleetController } from './presentation/courier-fleet.controller';
import { sweepDocumentFilesJob } from './presentation/jobs/sweep-document-files.job';
import {
  reportFleetMetricsJob,
  watchStuckJobsJob,
} from './presentation/jobs/fleet-monitoring.jobs';
import { ReadFleetHealth } from './application/use-cases/read-fleet-health.use-case';
import { MetricsRegistry } from '../../platform/metrics/metrics-registry';
import { deliveryJobSubscriptions } from './presentation/subscribers/delivery-jobs.subscriptions';

/** The provider of a fleet use case: the gate and the fleet's dependencies. */
function fleetUseCase<U>(
  type: new (gate: UseCaseGate, deps: FleetDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      COURIER_REPOSITORY,
      FLEET_RULES,
      CourierChanges,
      UNIT_OF_WORK,
      OBJECT_STORE,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      couriers: CourierRepository,
      rules: FleetRulesProvider,
      changes: CourierChanges,
      unitOfWork: UnitOfWork,
      files: ObjectStore,
      ids: IdGenerator,
      clock: Clock,
    ) => new type(gate, { couriers, rules, changes, unitOfWork, files, ids, clock }),
  };
}

/** The provider of a shift-plan, performance or message use case (handoff 66). */
function planningUseCase<U>(
  type: new (gate: UseCaseGate, deps: PlanningDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      COURIER_REPOSITORY,
      FLEET_RULES,
      SHIFT_PLAN_REPOSITORY,
      PERFORMANCE_READS,
      COURIER_MESSAGE_REPOSITORY,
      UNIT_OF_WORK,
      OUTBOX_WRITER,
      AUDIT_WRITER,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      couriers: CourierRepository,
      rules: FleetRulesProvider,
      plans: ShiftPlanRepository,
      reads: PerformanceReads,
      messages: CourierMessageRepository,
      unitOfWork: UnitOfWork,
      outbox: OutboxWriter,
      audit: AuditWriter,
      ids: IdGenerator,
      clock: Clock,
    ) =>
      new type(gate, {
        couriers,
        rules,
        plans,
        reads,
        messages,
        unitOfWork,
        outbox,
        audit,
        ids,
        clock,
      }),
  };
}

/** The provider of a use case that feeds the performance read model from events. */
function activityUseCase<U>(
  type: new (gate: UseCaseGate, deps: ActivityDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ACTIVITY_REPOSITORY, UNIT_OF_WORK, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      activity: ActivityRepository,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new type(gate, { activity, unitOfWork, clock }),
  };
}

/**
 * Fleet: the couriers of the hybrid fleet, their vehicles with capacity, their documents with
 * expiry, their shifts and idle time, and the answers to dispatch ("who can take this job now")
 * and payouts ("what is this payee"). It follows delivery's events to know which delivery each
 * courier carries (handoff 31). Every HTTP entry goes through a use case behind the
 * UseCaseGate: a courier manages their own profile and shift from the courier app; operators
 * and dispatchers review documents and decide about couriers from the panel.
 */
@Module({
  controllers: [CourierFleetController, AdminFleetController, AdminPlanningController],
  providers: [
    registerEvents('fleet', FLEET_EVENTS),
    registerAuditActions('fleet', FLEET_AUDIT_ACTIONS),
    registerPermissions('fleet', FLEET_PERMISSIONS),
    PersistenceModule.outboxWriterFor('fleet'),
    PersistenceModule.auditWriterFor('fleet'),
    CourierChanges,
    ...[
      ApplyAsCourier,
      ViewOwnCourierProfile,
      ViewCourierAppSettings,
      AddOwnVehicle,
      DeactivateOwnVehicle,
      SubmitOwnDocument,
      DownloadOwnDocument,
      ChangeOwnShift,
      ListCouriers,
      ViewCourier,
      ForceCourierOffline,
      ApproveCourier,
      SuspendCourier,
      ReinstateCourier,
      OffboardCourier,
      SetCourierTaxRegistration,
      VerifyCourierDocument,
      RejectCourierDocument,
      RevokeCourierDocument,
      DownloadCourierDocument,
      ListExpiringDocuments,
      DeactivateCourierVehicle,
      SetVehicleCapacity,
      ListVehicles,
      SweepDocumentFiles,
    ].map((type) => fleetUseCase<unknown>(type)),
    ...[
      ViewCourierPerformance,
      SendCourierMessage,
      ListCourierMessages,
      ListOwnMessages,
      ViewShiftPlanWeek,
      SetPlannedShift,
      RemovePlannedShift,
      CopyShiftPlanWeek,
      PublishShiftPlanWeek,
      ViewOwnShiftPlan,
    ].map((type) => planningUseCase<unknown>(type)),
    ...[RecordDeliveryBooked, RecordDeliveryProgress, RecordOfferEvent, PurgeFleetActivity].map(
      (type) => activityUseCase<unknown>(type),
    ),
    FleetDirectory,
    CourierRankingFacts,
    // Handoff 100: planned shifts and open-shift eligibility for forecasting.
    ShiftCoverage,
    ...fleetProviders,
    {
      provide: FollowDelivery,
      inject: [USE_CASE_GATE, COURIER_JOB_REPOSITORY, COURIER_REPOSITORY, UNIT_OF_WORK],
      useFactory: (
        gate: UseCaseGate,
        jobs: CourierJobRepository,
        couriers: CourierRepository,
        unitOfWork: UnitOfWork,
      ) => new FollowDelivery(gate, { jobs, couriers, unitOfWork }),
    },
    registerSubscriptionsFrom('fleet', [FollowDelivery], (follow: FollowDelivery) =>
      deliveryJobSubscriptions(follow),
    ),
    registerSubscriptionsFrom(
      'fleet',
      [RecordDeliveryBooked, RecordDeliveryProgress, RecordOfferEvent],
      (booked: RecordDeliveryBooked, progress: RecordDeliveryProgress, offers: RecordOfferEvent) =>
        activitySubscriptions(booked, progress, offers),
    ),
    {
      provide: ReadFleetHealth,
      inject: [USE_CASE_GATE, FLEET_HEALTH_READS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        reads: FleetHealthReads,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ReadFleetHealth(gate, { reads, unitOfWork, clock }),
    },
    registerJobsFrom(
      'fleet',
      [SweepDocumentFiles, ReadFleetHealth, MetricsRegistry, PurgeFleetActivity],
      (
        sweep: SweepDocumentFiles,
        health: ReadFleetHealth,
        metrics: MetricsRegistry,
        purge: PurgeFleetActivity,
      ) => [
        sweepDocumentFilesJob(sweep),
        purgeActivityJob(purge),
        reportFleetMetricsJob(health, metrics),
        watchStuckJobsJob(health, metrics),
      ],
    ),
  ],
  exports: [FleetDirectory, CourierRankingFacts, ShiftCoverage],
})
export class FleetModule {}

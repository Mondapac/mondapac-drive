import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import { FleetModule } from '../fleet';
import { type ForecastingDependencies } from './application/planner';
import {
  COURIER_TIER_STORE,
  DELIVERY_DEMAND_READS,
  DEMAND_STORE,
  FLEET_COVERAGE,
  FORECASTING_SETTINGS,
  OPEN_SHIFT_REPOSITORY,
  SNAPSHOT_STORE,
  type CourierTierStore,
  type DeliveryDemandReads,
  type DemandStore,
  type FleetCoverage,
  type ForecastingSettingsProvider,
  type OpenShiftRepository,
  type SnapshotStore,
} from './application/ports';
import { DemandForecastReader } from './application/use-cases/demand-forecast.use-case';
import {
  CancelOpenShift,
  ClaimOpenShift,
  CreateOpenShift,
  ListOpenShiftsForCourier,
  ReleaseOpenShift,
} from './application/use-cases/open-shifts.use-case';
import { RecordBooking, RecordCancellation } from './application/use-cases/record-demand.use-case';
import { SnapshotForecast } from './application/use-cases/snapshot-forecast.use-case';
import { ViewForecast, ViewForecastAccuracy } from './application/use-cases/view-forecast.use-case';
import { FORECASTING_PERMISSIONS } from './contracts/permissions';
import { RecordCourierTier } from './application/use-cases/record-courier-tier.use-case';
import { FORECASTING_AUDIT_ACTIONS } from './domain/audit-actions';
import { FORECASTING_EVENTS } from './domain/events';
import { courierTierSubscriptions } from './presentation/subscribers/courier-tier.subscriptions';
import { forecastingProviders } from './infrastructure/forecasting-providers';
import {
  AdminForecastingController,
  CourierOpenShiftsController,
} from './presentation/forecasting.controllers';
import { snapshotForecastJob } from './presentation/jobs/snapshot-forecast.job';
import { demandSubscriptions } from './presentation/subscribers/demand.subscriptions';

const FORECASTING_DEPENDENCIES = Symbol('ForecastingDependencies');

/** The provider of a use case over {@link ForecastingDependencies}. */
function forecastingUseCase<U>(
  type: new (gate: UseCaseGate, deps: ForecastingDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, FORECASTING_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: ForecastingDependencies) => new type(gate, deps),
  };
}

/**
 * Forecasting (handoff 100): the demand forecast per service area and slot for the coming days,
 * from a read model of bookings that subscribers to delivery's events keep; the couriers it
 * suggests against those booked (fleet's planned shifts and taken open shifts) and the gaps;
 * open shifts for gig couriers; the day-ahead forecasts kept to measure accuracy (MAPE).
 * Everything is a setting (Settings > Forecasting: off, shadow or on). Every HTTP entry goes
 * through a use case behind the UseCaseGate.
 */
@Module({
  imports: [DeliveryModule, FleetModule],
  controllers: [AdminForecastingController, CourierOpenShiftsController],
  providers: [
    registerPermissions('forecasting', FORECASTING_PERMISSIONS),
    registerAuditActions('forecasting', FORECASTING_AUDIT_ACTIONS),
    registerEvents('forecasting', FORECASTING_EVENTS),
    PersistenceModule.outboxWriterFor('forecasting'),
    PersistenceModule.auditWriterFor('forecasting'),
    ...forecastingProviders,
    {
      provide: FORECASTING_DEPENDENCIES,
      inject: [
        DEMAND_STORE,
        SNAPSHOT_STORE,
        OPEN_SHIFT_REPOSITORY,
        FORECASTING_SETTINGS,
        FLEET_COVERAGE,
        COURIER_TIER_STORE,
        UNIT_OF_WORK,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        demand: DemandStore,
        snapshots: SnapshotStore,
        openShifts: OpenShiftRepository,
        settings: ForecastingSettingsProvider,
        fleet: FleetCoverage,
        tiers: CourierTierStore,
        unitOfWork: UnitOfWork,
        outbox: OutboxWriter,
        audit: AuditWriter,
        ids: IdGenerator,
        clock: Clock,
      ): ForecastingDependencies => ({
        demand,
        snapshots,
        openShifts,
        settings,
        fleet,
        tiers,
        unitOfWork,
        outbox,
        audit,
        ids,
        clock,
      }),
    },
    ...[RecordBooking, RecordCancellation].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        DEMAND_STORE,
        DELIVERY_DEMAND_READS,
        FORECASTING_SETTINGS,
        UNIT_OF_WORK,
      ],
      useFactory: (
        gate: UseCaseGate,
        demand: DemandStore,
        deliveries: DeliveryDemandReads,
        settings: ForecastingSettingsProvider,
        unitOfWork: UnitOfWork,
      ) => new type(gate, { demand, deliveries, settings, unitOfWork }),
    })),
    ...[
      ViewForecast,
      ViewForecastAccuracy,
      SnapshotForecast,
      CreateOpenShift,
      CancelOpenShift,
      ListOpenShiftsForCourier,
      ClaimOpenShift,
      ReleaseOpenShift,
    ].map((type) => forecastingUseCase<unknown>(type)),
    // For incentives (handoff 98): the demand of the horizon, only while the forecast is on.
    {
      provide: DemandForecastReader,
      inject: [FORECASTING_DEPENDENCIES],
      useFactory: (deps: ForecastingDependencies) => new DemandForecastReader(deps),
    },
    registerSubscriptionsFrom(
      'forecasting',
      [RecordBooking, RecordCancellation],
      (booking: RecordBooking, cancellation: RecordCancellation) =>
        demandSubscriptions(booking, cancellation),
    ),
    // Incentives' tiers (handoff 98): higher tiers take new open shifts earlier.
    {
      provide: RecordCourierTier,
      inject: [USE_CASE_GATE, COURIER_TIER_STORE, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, tiers: CourierTierStore, unitOfWork: UnitOfWork) =>
        new RecordCourierTier(gate, { tiers, unitOfWork }),
    },
    registerSubscriptionsFrom('forecasting', [RecordCourierTier], (record: RecordCourierTier) =>
      courierTierSubscriptions(record),
    ),
    registerJobsFrom('forecasting', [SnapshotForecast], (snapshot: SnapshotForecast) => [
      snapshotForecastJob(snapshot),
    ]),
  ],
  exports: [DemandForecastReader],
})
export class ForecastingModule {}

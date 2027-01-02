import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import { PayoutsModule } from '../payouts';
import {
  COURIER_COSTS,
  DELIVERY_FACTS,
  REPORT_FACT_STORE,
  OPS_SUMMARY_WRITER,
  REPORT_SETTINGS,
  type CourierCosts,
  type OpsSummaryWriter,
  type DeliveryFacts,
  type ReportFactStore,
  type ReportSettingsProvider,
} from './application/ports';
import {
  RecordCourierCost,
  RecordDeliveryFacts,
  RecordDispatchFacts,
} from './application/use-cases/record-facts.use-case';
import {
  ExportReport,
  ExportReportWithMoney,
  ViewReport,
  ViewReportWithMoney,
} from './application/use-cases/view-report.use-case';
import {
  ReportSummaryAvailability,
  SummariseReport,
} from './application/use-cases/summarise-report.use-case';
import { DeliveryVolumes } from './application/use-cases/delivery-volumes.use-case';
import { REPORTING_PERMISSIONS } from './contracts/permissions';
import { reportingAiProviders } from './infrastructure/reporting-ai';
import { reportingProviders } from './infrastructure/reporting-providers';
import { AdminReportController } from './presentation/admin-report.controller';
import { reportSubscriptions } from './presentation/subscribers/report.subscriptions';

/**
 * Reporting (package 71): the panel's reports, from a read model of its own that subscribers to
 * delivery's and dispatch's events keep (each event makes it read the delivery's current facts
 * through delivery's system read; a delivered delivery's courier pay comes from payouts' system
 * read). Admins read the report and download its figures by day and area through use cases
 * behind the UseCaseGate. No recipient data is kept.
 */
@Module({
  imports: [DeliveryModule, PayoutsModule],
  controllers: [AdminReportController],
  exports: [DeliveryVolumes],
  providers: [
    registerPermissions('reporting', REPORTING_PERMISSIONS),
    ...reportingProviders,
    ...[RecordDeliveryFacts, RecordDispatchFacts, RecordCourierCost].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, REPORT_FACT_STORE, DELIVERY_FACTS, COURIER_COSTS, UNIT_OF_WORK],
      useFactory: (
        gate: UseCaseGate,
        store: ReportFactStore,
        deliveries: DeliveryFacts,
        costs: CourierCosts,
        unitOfWork: UnitOfWork,
      ) => new type(gate, { store, deliveries, costs, unitOfWork }),
    })),
    ...[ViewReport, ViewReportWithMoney, ExportReport, ExportReportWithMoney].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, REPORT_FACT_STORE, REPORT_SETTINGS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        store: ReportFactStore,
        settings: ReportSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new type(gate, { store, settings, unitOfWork, clock }),
    })),
    // Handoff 92: delivery counts for the incidents report.
    {
      provide: DeliveryVolumes,
      inject: [USE_CASE_GATE, REPORT_FACT_STORE, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, store: ReportFactStore, unitOfWork: UnitOfWork) =>
        new DeliveryVolumes(gate, { store, unitOfWork }),
    },
    // Handoff 84: the AI summary of a report (off until an admin turns it on).
    ...reportingAiProviders,
    {
      provide: SummariseReport,
      inject: [
        USE_CASE_GATE,
        REPORT_FACT_STORE,
        REPORT_SETTINGS,
        UNIT_OF_WORK,
        CLOCK,
        OPS_SUMMARY_WRITER,
      ],
      useFactory: (
        gate: UseCaseGate,
        store: ReportFactStore,
        settings: ReportSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        writer: OpsSummaryWriter,
      ) => new SummariseReport(gate, { store, settings, unitOfWork, clock, writer }),
    },
    {
      provide: ReportSummaryAvailability,
      inject: [USE_CASE_GATE, OPS_SUMMARY_WRITER],
      useFactory: (gate: UseCaseGate, writer: OpsSummaryWriter) =>
        new ReportSummaryAvailability(gate, writer),
    },
    registerSubscriptionsFrom(
      'reporting',
      [RecordDeliveryFacts, RecordDispatchFacts, RecordCourierCost],
      (facts: RecordDeliveryFacts, dispatch: RecordDispatchFacts, cost: RecordCourierCost) =>
        reportSubscriptions(facts, dispatch, cost),
    ),
  ],
})
export class ReportingModule {}

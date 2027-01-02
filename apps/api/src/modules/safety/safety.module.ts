import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { ServiceAreaDirectory } from '../../platform/market-config/service-area-directory';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import type { SafetyDependencies } from './application/dependencies';
import {
  COURIER_DELIVERIES,
  ON_CALL_NOTIFIER,
  SAFETY_SETTINGS,
  SAFETY_STORE,
  type CourierDeliveries,
  type OnCallNotifier,
  type SafetySettingsProvider,
  type SafetyStore,
} from './application/ports';
import {
  AcknowledgeSafetyAlert,
  CreateSafetyZone,
  EndSafetyZone,
  ListSafetyAlerts,
  ListSafetyReports,
  ListSafetyZones,
  ResolveSafetyAlert,
  ReviewSafetyReport,
  ViewSafetyAlert,
  ViewSafetySummary,
} from './application/use-cases/admin-safety.use-case';
import {
  AnswerSafetyCheck,
  ConfirmCheckIn,
  EndCheckIn,
  ListCourierAvoids,
  MarkCourierSafe,
  RaiseEmergency,
  RemoveCourierAvoid,
  RemoveEmergencyContact,
  ReportSafetyIssue,
  SendSafetyHeartbeat,
  SetEmergencyContact,
  StartCheckIn,
  ViewCourierSafety,
} from './application/use-cases/courier-safety.use-case';
import {
  ReadDispatchSafety,
  ReadNightDropText,
  SweepSafety,
} from './application/use-cases/system-safety.use-case';
import { SAFETY_PERMISSIONS } from './contracts/permissions';
import { SAFETY_AUDIT_ACTIONS } from './domain/audit-actions';
import { safetyProviders } from './infrastructure/safety-providers';
import { AdminSafetyController } from './presentation/admin-safety.controller';
import { CourierSafetyController } from './presentation/courier-safety.controller';
import { sweepSafetyJob } from './presentation/jobs/safety.jobs';

const DEPENDENCY_TOKENS = [
  SAFETY_STORE,
  COURIER_DELIVERIES,
  SAFETY_SETTINGS,
  ON_CALL_NOTIFIER,
  ServiceAreaDirectory,
  UNIT_OF_WORK,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every safety port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: SafetyDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      store: SafetyStore,
      deliveries: CourierDeliveries,
      settings: SafetySettingsProvider,
      notifier: OnCallNotifier,
      directory: ServiceAreaDirectory,
      unitOfWork: UnitOfWork,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        store,
        deliveries,
        settings,
        notifier,
        areas: (marketId) =>
          directory
            .areasOf(marketId as Parameters<ServiceAreaDirectory['areasOf']>[0])
            .map((area) => area.code),
        unitOfWork,
        audit,
        clock,
        ids,
      }),
  };
}

/**
 * Courier safety (package 91, WHS duty for employees and contractors): the emergency button with
 * the shared position and the ops on-call mail, check-in timers at night and at flagged places,
 * courier safety reports with "don't send me there again" (never a ranking or pay effect), the
 * ops review queue, unsafe zones dispatch holds jobs in, long-stop detection, and the recipient
 * SMS's outside-light reminder at night. Every switch and number is the `safety` settings
 * section. Dispatch reads `ReadDispatchSafety` and notifications `ReadNightDropText` in process.
 */
@Module({
  imports: [DeliveryModule],
  controllers: [CourierSafetyController, AdminSafetyController],
  providers: [
    registerPermissions('safety', SAFETY_PERMISSIONS),
    registerAuditActions('safety', SAFETY_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('safety'),
    ...safetyProviders,
    useCase(ViewCourierSafety),
    useCase(SendSafetyHeartbeat),
    useCase(RaiseEmergency),
    useCase(MarkCourierSafe),
    useCase(AnswerSafetyCheck),
    useCase(SetEmergencyContact),
    useCase(RemoveEmergencyContact),
    useCase(StartCheckIn),
    useCase(ConfirmCheckIn),
    useCase(EndCheckIn),
    useCase(ReportSafetyIssue),
    useCase(ListCourierAvoids),
    useCase(RemoveCourierAvoid),
    useCase(ViewSafetySummary),
    useCase(ListSafetyAlerts),
    useCase(ViewSafetyAlert),
    useCase(AcknowledgeSafetyAlert),
    useCase(ResolveSafetyAlert),
    useCase(ListSafetyReports),
    useCase(ReviewSafetyReport),
    useCase(ListSafetyZones),
    useCase(CreateSafetyZone),
    useCase(EndSafetyZone),
    useCase(SweepSafety),
    useCase(ReadDispatchSafety),
    useCase(ReadNightDropText),
    registerJobsFrom('safety', [SweepSafety], (sweep: SweepSafety) => [sweepSafetyJob(sweep)]),
  ],
  exports: [ReadDispatchSafety, ReadNightDropText],
})
export class SafetyModule {}

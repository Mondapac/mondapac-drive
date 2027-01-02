import { Logger, Module, type FactoryProvider, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule, PhotoProofPolicies } from '../delivery';
import { TrackingModule } from '../tracking';
import type { IntegrityDependencies } from './application/dependencies';
import { CourierPhotoProof } from './application/photo-proof';
import {
  DELIVERY_DROPOFFS,
  DELIVERY_TRAILS,
  INTEGRITY_KEYS,
  INTEGRITY_REPOSITORY,
  INTEGRITY_SETTINGS,
  type DeliveryDropoffs,
  type DeliveryTrails,
  type IntegrityKeys,
  type IntegrityRepository,
  type IntegritySettingsProvider,
} from './application/ports';
import { MyIntegrity, ReportDevice } from './application/use-cases/device.use-case';
import { PurgeIntegrityData } from './application/use-cases/purge.use-case';
import {
  RecordDelivered,
  RecordDispatch,
  RecordFailed,
} from './application/use-cases/record-signals.use-case';
import {
  DecideCase,
  DecideSuspension,
  GetCase,
  ListCases,
  ShadowSignals,
} from './application/use-cases/review.use-case';
import { INTEGRITY_PERMISSIONS } from './contracts/permissions';
import { INTEGRITY_AUDIT_ACTIONS } from './domain/audit-actions';
import { integrityProviders } from './infrastructure/integrity-providers';
import { AdminIntegrityController } from './presentation/admin-integrity.controller';
import { CourierIntegrityController } from './presentation/courier-integrity.controller';
import { purgeIntegrityJob } from './presentation/jobs/purge-integrity.job';
import { integritySubscriptions } from './presentation/subscribers/integrity.subscriptions';

const DEPENDENCY_TOKENS = [
  INTEGRITY_REPOSITORY,
  INTEGRITY_KEYS,
  DELIVERY_DROPOFFS,
  DELIVERY_TRAILS,
  INTEGRITY_SETTINGS,
  UNIT_OF_WORK,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every integrity port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: IntegrityDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      store: IntegrityRepository,
      keys: IntegrityKeys,
      dropoffs: DeliveryDropoffs,
      trails: DeliveryTrails,
      settings: IntegritySettingsProvider,
      unitOfWork: UnitOfWork,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) => new type(gate, { store, keys, dropoffs, trails, settings, unitOfWork, audit, clock, ids }),
  };
}

/**
 * Fraud and integrity signals (handoff 99). Detectors on delivery's and dispatch's events (a
 * delivered delivery's trail, a failed delivery's address, declined offers taken back with a pay
 * boost) and on the courier app's device reports (mock locations, a tampered device, an install
 * shared by couriers, a courier on many installs) raise signals; each signal's switch (off,
 * shadow, on), score and thresholds are Market settings (Settings > Integrity). Live signals
 * gather in one open case per courier, which only a person decides (warn, require photo proof,
 * suspend, dismiss; audited). The system never penalises a courier (handoff 89 rule 5).
 */
@Module({
  imports: [DeliveryModule, TrackingModule],
  controllers: [AdminIntegrityController, CourierIntegrityController],
  providers: [
    registerPermissions('integrity', INTEGRITY_PERMISSIONS),
    registerAuditActions('integrity', INTEGRITY_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('integrity'),
    ...integrityProviders,
    useCase(RecordDelivered),
    useCase(RecordFailed),
    useCase(RecordDispatch),
    useCase(ReportDevice),
    useCase(MyIntegrity),
    useCase(ListCases),
    useCase(GetCase),
    useCase(DecideCase),
    useCase(DecideSuspension),
    useCase(ShadowSignals),
    useCase(PurgeIntegrityData),
    {
      provide: CourierPhotoProof,
      inject: [INTEGRITY_REPOSITORY, UNIT_OF_WORK, CLOCK],
      useFactory: (store: IntegrityRepository, unitOfWork: UnitOfWork, clock: Clock) =>
        new CourierPhotoProof(store, unitOfWork, clock),
    },
    registerSubscriptionsFrom(
      'integrity',
      [RecordDelivered, RecordFailed, RecordDispatch],
      (delivered: RecordDelivered, failed: RecordFailed, dispatch: RecordDispatch) =>
        integritySubscriptions(delivered, failed, dispatch),
    ),
    registerJobsFrom('integrity', [PurgeIntegrityData], (purge: PurgeIntegrityData) => [
      purgeIntegrityJob(purge),
    ]),
  ],
})
export class IntegrityModule implements OnModuleInit {
  readonly #logger = new Logger('IntegrityModule');

  constructor(
    private readonly policies: PhotoProofPolicies,
    private readonly photoProof: CourierPhotoProof,
  ) {}

  /**
   * Delivery refuses a PIN from a courier a reviewer asked for photo proof. A failed read is
   * logged (code only) and delivery then asks for a photo.
   */
  onModuleInit(): void {
    this.policies.use({
      required: async (context) => {
        try {
          return await this.photoProof.required(context);
        } catch (error) {
          this.#logger.warn({ event: 'integrity.photo-proof-read-failed' });
          throw error;
        }
      },
    });
  }
}

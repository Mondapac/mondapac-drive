import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule, ViewBooking } from '../delivery';
import { IdentityModule } from '../identity';
import { NotificationsModule } from '../notifications';
import { IssueMerchantTrackingLink, TrackingModule } from '../tracking';
import type { MerchantApiDependencies } from './application/dependencies';
import {
  IDEMPOTENCY_STORE,
  KEY_PROFILES,
  KEY_REQUEST_COUNTER,
  MERCHANT_API_SETTINGS,
  type IdempotencyStore,
  type KeyProfileRepository,
  type KeyRequestCounter,
  type MerchantApiSettingsProvider,
} from './application/ports';
import {
  AuthoriseApiCall,
  BeginIdempotentRequest,
  FinishIdempotentRequest,
  PurgeExpiredIdempotencyKeys,
} from './application/use-cases/api-access.use-case';
import { ListKeyProfiles, SetKeyProfile } from './application/use-cases/key-profiles.use-case';
import { IssueDeliveryTrackingLink } from './application/use-cases/tracking-link.use-case';
import { DefaultKeyProfiles } from './infrastructure/default-key-profiles';
import { MERCHANT_API_PERMISSIONS } from './contracts/permissions';
import { MERCHANT_API_AUDIT_ACTIONS } from './domain/audit-actions';
import { MerchantDeliveryTrackingLinkController } from './presentation/delivery-tracking-link.controller';
import { merchantApiProviders } from './infrastructure/merchant-api-providers';
import { API_KEY_POLICY, API_KEY_PROFILES } from '../../platform/api-key-policy';
import { MerchantApiKeyPolicy } from './presentation/api-key-policy.adapter';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { idempotencyPurgeJob } from './presentation/jobs/merchant-api.jobs';
import { AdminKeyProfilesController } from './presentation/admin-key-profiles.controller';
import { MerchantApiV1Controller } from './presentation/v1.controller';

/** The provider of one use case: the gate and every merchant-api port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: MerchantApiDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      KEY_PROFILES,
      IDEMPOTENCY_STORE,
      MERCHANT_API_SETTINGS,
      KEY_REQUEST_COUNTER,
      UNIT_OF_WORK,
      AUDIT_WRITER,
      CLOCK,
      ID_GENERATOR,
    ],
    useFactory: (
      gate: UseCaseGate,
      profiles: KeyProfileRepository,
      idempotency: IdempotencyStore,
      settings: MerchantApiSettingsProvider,
      counter: KeyRequestCounter,
      unitOfWork: UnitOfWork,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, { profiles, idempotency, settings, counter, unitOfWork, audit, clock, ids }),
  };
}

/**
 * The public merchant API v1 and store plugins (package 104): versioned routes at `/v1` over
 * delivery's merchant use cases and notifications' webhook endpoints, for outside stores and the
 * Shopify and WooCommerce plugins (`integrations/`). Owns key profiles (scopes, per-key limits),
 * idempotency keys and the gate every v1 request passes; the keys themselves are identity's.
 * Settings > Merchant API switches and tunes it per Market.
 */
@Module({
  imports: [DeliveryModule, NotificationsModule, TrackingModule, IdentityModule],
  controllers: [
    MerchantApiV1Controller,
    AdminKeyProfilesController,
    MerchantDeliveryTrackingLinkController,
  ],
  providers: [
    registerPermissions('merchant-api', MERCHANT_API_PERMISSIONS),
    registerAuditActions('merchant-api', MERCHANT_API_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('merchant-api'),
    ...merchantApiProviders,
    useCase(AuthoriseApiCall),
    useCase(BeginIdempotentRequest),
    useCase(FinishIdempotentRequest),
    useCase(PurgeExpiredIdempotencyKeys),
    registerJobsFrom(
      'merchant-api',
      [PurgeExpiredIdempotencyKeys],
      (purge: PurgeExpiredIdempotencyKeys) => [idempotencyPurgeJob(purge)],
    ),
    useCase(ListKeyProfiles),
    useCase(SetKeyProfile),
    {
      provide: IssueDeliveryTrackingLink,
      inject: [USE_CASE_GATE, ViewBooking, IssueMerchantTrackingLink],
      useFactory: (
        gate: UseCaseGate,
        viewBooking: ViewBooking,
        issueLink: IssueMerchantTrackingLink,
      ) => new IssueDeliveryTrackingLink(gate, { viewBooking, issueLink }),
    },
    // The policy the older merchant routes guard with (platform/api-key-policy, Hassan H1).
    {
      provide: API_KEY_POLICY,
      inject: [AuthoriseApiCall],
      useFactory: (authorise: AuthoriseApiCall) => new MerchantApiKeyPolicy(authorise),
    },
    {
      provide: API_KEY_PROFILES,
      inject: [KEY_PROFILES, CLOCK],
      useFactory: (profiles: KeyProfileRepository, clock: Clock) =>
        new DefaultKeyProfiles(profiles, clock),
    },
  ],
  exports: [API_KEY_POLICY, API_KEY_PROFILES],
})
export class MerchantApiModule {}

import { Module, type FactoryProvider } from '@nestjs/common';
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
import { DeliveryModule } from '../delivery';
import { TrackingModule } from '../tracking';
import type { CommunicationsDependencies } from './application/dependencies';
import {
  COMMUNICATIONS_REPOSITORY,
  COMMUNICATIONS_SECRETS,
  COMMUNICATIONS_SETTINGS,
  DELIVERY_CONTACT_READER,
  MASKED_VOICE,
  POST_LIMITER,
  RECIPIENT_LINKS,
  WEBHOOK_VERIFIER,
  type CommunicationsRepository,
  type CommunicationsSecrets,
  type CommunicationsSettingsProvider,
  type DeliveryContactReader,
  type MaskedVoice,
  type PostLimiter,
  type RecipientLinks,
  type WebhookVerifier,
} from './application/ports';
import {
  CloseRelay,
  ListRelays,
  ListReports,
  PostDispatchMessage,
  ResolveReport,
  ViewTranscript,
} from './application/use-cases/admin.use-case';
import {
  PostCourierMessage,
  ReportCourierMessage,
  RequestCall,
  ViewCourierConversation,
} from './application/use-cases/courier.use-case';
import {
  PurgeCommunications,
  SyncMaskingSession,
} from './application/use-cases/maintenance.use-case';
import {
  PostRecipientMessage,
  ReportRecipientMessage,
  ViewRecipientChat,
} from './application/use-cases/recipient.use-case';
import {
  AnswerVoiceCall,
  EnterCallCode,
  ReceiveInboundSms,
  RecordCallStatus,
} from './application/use-cases/webhooks.use-case';
import { COMMUNICATIONS_PERMISSIONS } from './contracts/permissions';
import { COMMUNICATIONS_AUDIT_ACTIONS } from './domain/audit-actions';
import { communicationsProviders } from './infrastructure/communications-providers';
import { AdminCommunicationsController } from './presentation/admin-communications.controller';
import { CourierCommunicationsController } from './presentation/courier-communications.controller';
import { purgeCommunicationsJob } from './presentation/jobs/purge-communications.job';
import { RecipientCommunicationsController } from './presentation/recipient-communications.controller';
import { deliverySubscriptions } from './presentation/subscribers/delivery.subscriptions';
import { TwilioWebhookController } from './presentation/twilio-webhook.controller';

/** The ports of {@link CommunicationsDependencies}, in the order the factory receives them. */
const DEPENDENCY_TOKENS = [
  COMMUNICATIONS_REPOSITORY,
  DELIVERY_CONTACT_READER,
  RECIPIENT_LINKS,
  MASKED_VOICE,
  WEBHOOK_VERIFIER,
  COMMUNICATIONS_SECRETS,
  COMMUNICATIONS_SETTINGS,
  POST_LIMITER,
  UNIT_OF_WORK,
  AUDIT_WRITER,
  CLOCK,
  ID_GENERATOR,
];

/** The provider of one use case: the gate and every communications port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: CommunicationsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...DEPENDENCY_TOKENS],
    useFactory: (
      gate: UseCaseGate,
      repository: CommunicationsRepository,
      contacts: DeliveryContactReader,
      links: RecipientLinks,
      voice: MaskedVoice,
      webhooks: WebhookVerifier,
      secrets: CommunicationsSecrets,
      settings: CommunicationsSettingsProvider,
      limiter: PostLimiter,
      unitOfWork: UnitOfWork,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) =>
      new type(gate, {
        repository,
        contacts,
        links,
        voice,
        webhooks,
        secrets,
        settings,
        limiter,
        unitOfWork,
        audit,
        clock,
        ids,
      }),
  };
}

/**
 * Number masking and chat (handoff 90): a courier and a recipient call and write to each other
 * without either seeing the other's number, and a courier and a dispatcher write per delivery.
 * Calls go through Drive's pool numbers at the provider; where that cannot run, a dispatcher
 * relays. Transcripts are role-gated, audited and purged after the Market's retention.
 */
@Module({
  imports: [DeliveryModule, TrackingModule],
  controllers: [
    AdminCommunicationsController,
    CourierCommunicationsController,
    RecipientCommunicationsController,
    TwilioWebhookController,
  ],
  providers: [
    registerPermissions('communications', COMMUNICATIONS_PERMISSIONS),
    registerAuditActions('communications', COMMUNICATIONS_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('communications'),
    ...communicationsProviders,
    useCase(ViewCourierConversation),
    useCase(PostCourierMessage),
    useCase(RequestCall),
    useCase(ReportCourierMessage),
    useCase(ViewRecipientChat),
    useCase(PostRecipientMessage),
    useCase(ReportRecipientMessage),
    useCase(ViewTranscript),
    useCase(PostDispatchMessage),
    useCase(ListReports),
    useCase(ResolveReport),
    useCase(ListRelays),
    useCase(CloseRelay),
    useCase(AnswerVoiceCall),
    useCase(EnterCallCode),
    useCase(RecordCallStatus),
    useCase(ReceiveInboundSms),
    useCase(SyncMaskingSession),
    useCase(PurgeCommunications),
    registerSubscriptionsFrom('communications', [SyncMaskingSession], (sync: SyncMaskingSession) =>
      deliverySubscriptions(sync),
    ),
    registerJobsFrom('communications', [PurgeCommunications], (purge: PurgeCommunications) => [
      purgeCommunicationsJob(purge),
    ]),
  ],
})
export class CommunicationsModule {}

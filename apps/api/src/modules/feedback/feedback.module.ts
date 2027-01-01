import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { DeliveryModule } from '../delivery';
import { TrackingModule } from '../tracking';
import {
  DELIVERY_FACTS,
  FEEDBACK_REPOSITORY,
  FEEDBACK_SETTINGS,
  TIP_CHECKOUT,
  TRACKING_LINKS,
  type DeliveryFactsReader,
  type FeedbackDependencies,
  type FeedbackRepository,
  type FeedbackSettingsProvider,
  type TipCheckout,
  type TrackingLinks,
} from './application/ports';
import {
  CloseProblem,
  CloseRequest,
  CloseReview,
  ListProblems,
  ListRatings,
  ListRequests,
  ListTips,
  PurgeFeedback,
  ViewDeliveryFeedback,
  ViewRatingSummary,
} from './application/use-cases/admin.use-case';
import { RateStop, ViewCourierFeedback } from './application/use-cases/courier.use-case';
import {
  ChangeRecipientPreferences,
  RateDelivery,
  ReportDeliveryProblem,
  RequestNewWindow,
  StartTip,
  ViewRecipientFeedback,
  ViewRecipientProofPhoto,
} from './application/use-cases/recipient.use-case';
import { FEEDBACK_PERMISSIONS } from './contracts/permissions';
import { FEEDBACK_AUDIT_ACTIONS } from './domain/audit-actions';
import { FEEDBACK_EVENTS } from './domain/events';
import { feedbackProviders } from './infrastructure/feedback-providers';
import { AdminFeedbackController } from './presentation/admin-feedback.controller';
import { CourierFeedbackController } from './presentation/courier-feedback.controller';
import { purgeFeedbackJob } from './presentation/jobs/purge-feedback.job';
import { RecipientFeedbackController } from './presentation/recipient-feedback.controller';

const FEEDBACK_DEPENDENCIES = Symbol('FeedbackDependencies');

/** The provider of a use case over {@link FeedbackDependencies}. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: FeedbackDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, FEEDBACK_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: FeedbackDependencies) => new type(gate, deps),
  };
}

/**
 * Feedback (handoff 95): what the recipient does on the tracking page (instructions, a safe
 * place, leave at the door or hand it to me, a new window, a problem report, a rating, a tip, the
 * proof photo) and the courier's ratings of the pickup and the drop-off, with the panel's review
 * list and summaries. Every action is a setting (Settings > Tracking page). A low rating opens a
 * review for a person and never acts on a courier (Fair Work). Requests for a new window reach the
 * merchant as the `delivery.recipient-request` webhook (notifications). Every HTTP entry goes
 * through a use case behind the UseCaseGate.
 */
@Module({
  imports: [DeliveryModule, TrackingModule],
  controllers: [RecipientFeedbackController, CourierFeedbackController, AdminFeedbackController],
  providers: [
    registerPermissions('feedback', FEEDBACK_PERMISSIONS),
    registerEvents('feedback', FEEDBACK_EVENTS),
    registerAuditActions('feedback', FEEDBACK_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('feedback'),
    PersistenceModule.auditWriterFor('feedback'),
    ...feedbackProviders,
    {
      provide: FEEDBACK_DEPENDENCIES,
      inject: [
        FEEDBACK_REPOSITORY,
        DELIVERY_FACTS,
        TRACKING_LINKS,
        FEEDBACK_SETTINGS,
        TIP_CHECKOUT,
        UNIT_OF_WORK,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        CLOCK,
        ID_GENERATOR,
      ],
      useFactory: (
        repository: FeedbackRepository,
        deliveries: DeliveryFactsReader,
        links: TrackingLinks,
        settings: FeedbackSettingsProvider,
        tips: TipCheckout,
        unitOfWork: UnitOfWork,
        outbox: OutboxWriter,
        audit: AuditWriter,
        clock: Clock,
        ids: IdGenerator,
      ): FeedbackDependencies => ({
        repository,
        deliveries,
        links,
        settings,
        tips,
        unitOfWork,
        outbox,
        audit,
        clock,
        ids,
      }),
    },
    ...[
      ViewRecipientFeedback,
      ChangeRecipientPreferences,
      RequestNewWindow,
      RateDelivery,
      ReportDeliveryProblem,
      StartTip,
      ViewRecipientProofPhoto,
      ViewCourierFeedback,
      RateStop,
      ListRatings,
      CloseReview,
      ViewRatingSummary,
      ListProblems,
      CloseProblem,
      ListRequests,
      CloseRequest,
      ListTips,
      ViewDeliveryFeedback,
      PurgeFeedback,
    ].map((type) =>
      useCase(type as new (gate: UseCaseGate, deps: FeedbackDependencies) => unknown),
    ),
    registerJobsFrom('feedback', [PurgeFeedback], (purge: PurgeFeedback) => [
      purgeFeedbackJob(purge),
    ]),
  ],
})
export class FeedbackModule {}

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
import { BillingModule } from '../billing';
import { DeliveryModule } from '../delivery';
import { IdentityModule } from '../identity';
import { TrackingModule } from '../tracking';
import {
  ARRIVING_DELIVERIES,
  DELIVERY_CONTACTS,
  FEE_LINE_NOTICES,
  type FeeLineNotices,
  NOTIFICATION_SETTINGS,
  COURIER_SESSIONS,
  OUTBOUND_REPOSITORY,
  PUSH_DEVICES,
  PUSH_SENDER,
  SMS_SENDER,
  TRACKING_LINKS,
  WEBHOOK_SIGNER,
  WEBHOOK_SUBSCRIPTIONS,
  WEBHOOK_TRANSPORT,
  type ArrivingDeliveries,
  type CourierSessions,
  type DeliveryContacts,
  type NotificationSettingsProvider,
  type OutboundRepository,
  type PushDeviceRepository,
  type PushSender,
  type SmsSender,
  type TrackingLinks,
  type WebhookSigner,
  type WebhookSubscriptionRepository,
  type WebhookTransport,
} from './application/ports';
import { ListAllWebhookSubscriptions } from './application/use-cases/admin-webhook-subscriptions.use-case';
import {
  ChangeWebhookEventTypes,
  DisableWebhookSubscription,
  ListWebhookSubscriptions,
  RotateWebhookSecret,
} from './application/use-cases/change-webhook-subscription.use-case';
import { ReadNightDropText, SafetyModule } from '../safety';
import { DispatchSms } from './application/use-cases/dispatch-sms.use-case';
import { DispatchWebhooks } from './application/use-cases/dispatch-webhooks.use-case';
import {
  ForgetPushDevices,
  RegisterPushDevice,
  RemovePushDevice,
} from './application/use-cases/push-devices.use-case';
import { QueueArrivingSms } from './application/use-cases/queue-arriving-sms.use-case';
import { RecordDeliveryChange } from './application/use-cases/record-delivery-change.use-case';
import { RecordFeeLineNotice } from './application/use-cases/record-fee-line.use-case';
import { feeLineSubscriptions } from './presentation/subscribers/fee-line.subscriptions';
import {
  ListDeadWebhookCalls,
  ResendWebhookCall,
} from './application/use-cases/resend-webhook-call.use-case';
import { SendMessagePush } from './application/use-cases/send-message-push.use-case';
import { ResendRecipientSms } from './application/use-cases/resend-recipient-sms.use-case';
import { SendOfferPush } from './application/use-cases/send-offer-push.use-case';
import { messagePushSubscriptions } from './presentation/subscribers/message-push.subscriptions';
import { SubscribeToWebhooks } from './application/use-cases/subscribe-to-webhooks.use-case';
import { NOTIFICATIONS_PERMISSIONS } from './contracts/permissions';
import { NOTIFICATIONS_AUDIT_ACTIONS } from './domain/audit';
import { notificationsProviders } from './infrastructure/notifications-providers';
import {
  arrivingSweepJob,
  smsDispatchJob,
  webhookDispatchJob,
} from './presentation/jobs/notifications.jobs';
import {
  AdminRecipientSmsController,
  AdminWebhookCallController,
  AdminWebhookSubscriptionController,
  CourierPushDeviceController,
  MerchantWebhookController,
} from './presentation/notifications.controller';
import { deliveryChangeSubscriptions } from './presentation/subscribers/delivery-change.subscriptions';
import { incidentChangeSubscriptions } from './presentation/subscribers/incident-change.subscriptions';
import { pushSubscriptions } from './presentation/subscribers/push.subscriptions';

/** A merchant's change of its own subscription: the gate, the store, the signer, the audit. */
function subscriptionChange<U>(
  type: new (
    gate: UseCaseGate,
    deps: {
      subscriptions: WebhookSubscriptionRepository;
      signer: WebhookSigner;
      settings: NotificationSettingsProvider;
      audit: AuditWriter;
      unitOfWork: UnitOfWork;
      clock: Clock;
    },
  ) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      WEBHOOK_SUBSCRIPTIONS,
      WEBHOOK_SIGNER,
      NOTIFICATION_SETTINGS,
      AUDIT_WRITER,
      UNIT_OF_WORK,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      subscriptions: WebhookSubscriptionRepository,
      signer: WebhookSigner,
      settings: NotificationSettingsProvider,
      audit: AuditWriter,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new type(gate, { subscriptions, signer, settings, audit, unitOfWork, clock }),
  };
}

/**
 * Notifications: signed status webhooks to merchants and recipient SMS for delivery changes,
 * queued in PostgreSQL from the delivery events and sent with retries by two worker jobs, and
 * courier push for new offers. Every entry is a use case behind the UseCaseGate: the
 * subscriptions and jobs run as the Market's system actor, a merchant manages its own webhook
 * subscriptions with its API key, a courier registers its session's push device, and an
 * operator re-sends a dead-lettered call. Webhook changes are audited.
 */
@Module({
  imports: [DeliveryModule, TrackingModule, IdentityModule, BillingModule, SafetyModule],
  controllers: [
    MerchantWebhookController,
    AdminWebhookCallController,
    AdminWebhookSubscriptionController,
    CourierPushDeviceController,
    AdminRecipientSmsController,
  ],
  providers: [
    registerPermissions('notifications', NOTIFICATIONS_PERMISSIONS),
    PersistenceModule.auditWriterFor('notifications'),
    registerAuditActions('notifications', NOTIFICATIONS_AUDIT_ACTIONS),
    ...notificationsProviders,
    {
      provide: SubscribeToWebhooks,
      inject: [
        USE_CASE_GATE,
        WEBHOOK_SUBSCRIPTIONS,
        WEBHOOK_SIGNER,
        AUDIT_WRITER,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        subscriptions: WebhookSubscriptionRepository,
        signer: WebhookSigner,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ) => new SubscribeToWebhooks(gate, { subscriptions, signer, audit, unitOfWork, ids, clock }),
    },
    subscriptionChange(RotateWebhookSecret),
    subscriptionChange(ChangeWebhookEventTypes),
    subscriptionChange(DisableWebhookSubscription),
    {
      provide: ListWebhookSubscriptions,
      inject: [USE_CASE_GATE, WEBHOOK_SUBSCRIPTIONS, UNIT_OF_WORK],
      useFactory: (
        gate: UseCaseGate,
        subscriptions: WebhookSubscriptionRepository,
        unitOfWork: UnitOfWork,
      ) => new ListWebhookSubscriptions(gate, { subscriptions, unitOfWork }),
    },
    {
      provide: RecordDeliveryChange,
      inject: [
        USE_CASE_GATE,
        DELIVERY_CONTACTS,
        WEBHOOK_SUBSCRIPTIONS,
        OUTBOUND_REPOSITORY,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        contacts: DeliveryContacts,
        subscriptions: WebhookSubscriptionRepository,
        outbound: OutboundRepository,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ) =>
        new RecordDeliveryChange(gate, {
          contacts,
          subscriptions,
          outbound,
          unitOfWork,
          ids,
          clock,
        }),
    },
    {
      provide: RecordFeeLineNotice,
      inject: [
        USE_CASE_GATE,
        FEE_LINE_NOTICES,
        WEBHOOK_SUBSCRIPTIONS,
        OUTBOUND_REPOSITORY,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        notices: FeeLineNotices,
        subscriptions: WebhookSubscriptionRepository,
        outbound: OutboundRepository,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ) =>
        new RecordFeeLineNotice(gate, { notices, subscriptions, outbound, unitOfWork, ids, clock }),
    },
    {
      provide: DispatchWebhooks,
      inject: [
        USE_CASE_GATE,
        OUTBOUND_REPOSITORY,
        WEBHOOK_SUBSCRIPTIONS,
        WEBHOOK_SIGNER,
        WEBHOOK_TRANSPORT,
        NOTIFICATION_SETTINGS,
        UNIT_OF_WORK,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        outbound: OutboundRepository,
        subscriptions: WebhookSubscriptionRepository,
        signer: WebhookSigner,
        transport: WebhookTransport,
        settings: NotificationSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) =>
        new DispatchWebhooks(gate, {
          outbound,
          subscriptions,
          signer,
          transport,
          settings,
          unitOfWork,
          clock,
        }),
    },
    {
      provide: DispatchSms,
      inject: [
        USE_CASE_GATE,
        OUTBOUND_REPOSITORY,
        DELIVERY_CONTACTS,
        TRACKING_LINKS,
        SMS_SENDER,
        NOTIFICATION_SETTINGS,
        UNIT_OF_WORK,
        CLOCK,
        ReadNightDropText,
      ],
      useFactory: (
        gate: UseCaseGate,
        outbound: OutboundRepository,
        contacts: DeliveryContacts,
        tracking: TrackingLinks,
        sender: SmsSender,
        settings: NotificationSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
        night: ReadNightDropText,
      ) =>
        new DispatchSms(gate, {
          outbound,
          contacts,
          tracking,
          sender,
          settings,
          unitOfWork,
          clock,
          // Package 91: the outside-light reminder of night drop-offs.
          nightDropText: async (context, at) => {
            const result = await night.execute(context, { at });
            return result.ok ? result.value : null;
          },
        }),
    },
    {
      provide: QueueArrivingSms,
      inject: [
        USE_CASE_GATE,
        ARRIVING_DELIVERIES,
        DELIVERY_CONTACTS,
        OUTBOUND_REPOSITORY,
        NOTIFICATION_SETTINGS,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        arriving: ArrivingDeliveries,
        contacts: DeliveryContacts,
        outbound: OutboundRepository,
        settings: NotificationSettingsProvider,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ) =>
        new QueueArrivingSms(gate, {
          arriving,
          contacts,
          outbound,
          settings,
          unitOfWork,
          ids,
          clock,
        }),
    },
    {
      provide: ResendWebhookCall,
      inject: [USE_CASE_GATE, OUTBOUND_REPOSITORY, AUDIT_WRITER, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        outbound: OutboundRepository,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ResendWebhookCall(gate, { outbound, audit, unitOfWork, clock }),
    },
    {
      provide: ResendRecipientSms,
      inject: [USE_CASE_GATE, OUTBOUND_REPOSITORY, AUDIT_WRITER, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        outbound: OutboundRepository,
        audit: AuditWriter,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new ResendRecipientSms(gate, { outbound, audit, unitOfWork, clock }),
    },
    {
      provide: ListAllWebhookSubscriptions,
      inject: [USE_CASE_GATE, WEBHOOK_SUBSCRIPTIONS, UNIT_OF_WORK],
      useFactory: (
        gate: UseCaseGate,
        subscriptions: WebhookSubscriptionRepository,
        unitOfWork: UnitOfWork,
      ) => new ListAllWebhookSubscriptions(gate, { subscriptions, unitOfWork }),
    },
    {
      provide: ListDeadWebhookCalls,
      inject: [USE_CASE_GATE, OUTBOUND_REPOSITORY, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, outbound: OutboundRepository, unitOfWork: UnitOfWork) =>
        new ListDeadWebhookCalls(gate, { outbound, unitOfWork }),
    },
    {
      provide: RegisterPushDevice,
      inject: [
        USE_CASE_GATE,
        PUSH_DEVICES,
        NOTIFICATION_SETTINGS,
        UNIT_OF_WORK,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        devices: PushDeviceRepository,
        settings: NotificationSettingsProvider,
        unitOfWork: UnitOfWork,
        ids: IdGenerator,
        clock: Clock,
      ) => new RegisterPushDevice(gate, { devices, settings, unitOfWork, ids, clock }),
    },
    {
      provide: RemovePushDevice,
      inject: [USE_CASE_GATE, PUSH_DEVICES, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, devices: PushDeviceRepository, unitOfWork: UnitOfWork) =>
        new RemovePushDevice(gate, { devices, unitOfWork }),
    },
    {
      provide: ForgetPushDevices,
      inject: [USE_CASE_GATE, PUSH_DEVICES, UNIT_OF_WORK],
      useFactory: (gate: UseCaseGate, devices: PushDeviceRepository, unitOfWork: UnitOfWork) =>
        new ForgetPushDevices(gate, { devices, unitOfWork }),
    },
    {
      provide: SendOfferPush,
      inject: [
        USE_CASE_GATE,
        PUSH_DEVICES,
        PUSH_SENDER,
        COURIER_SESSIONS,
        NOTIFICATION_SETTINGS,
        UNIT_OF_WORK,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        devices: PushDeviceRepository,
        sender: PushSender,
        sessions: CourierSessions,
        settings: NotificationSettingsProvider,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new SendOfferPush(gate, { devices, sender, sessions, settings, unitOfWork, clock }),
    },
    {
      provide: SendMessagePush,
      inject: [USE_CASE_GATE, PUSH_DEVICES, PUSH_SENDER, COURIER_SESSIONS, UNIT_OF_WORK, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        devices: PushDeviceRepository,
        sender: PushSender,
        sessions: CourierSessions,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) => new SendMessagePush(gate, { devices, sender, sessions, unitOfWork, clock }),
    },
    registerSubscriptionsFrom(
      'notifications',
      [
        RecordDeliveryChange,
        SendOfferPush,
        ForgetPushDevices,
        SendMessagePush,
        RecordFeeLineNotice,
      ],
      (
        record: RecordDeliveryChange,
        push: SendOfferPush,
        forget: ForgetPushDevices,
        message: SendMessagePush,
        feeLine: RecordFeeLineNotice,
      ) => [
        ...deliveryChangeSubscriptions(record),
        // Handoff 92: incidents of the merchant's deliveries as `delivery.incident.*` webhooks.
        ...incidentChangeSubscriptions(record),
        ...pushSubscriptions(push, forget),
        ...messagePushSubscriptions(message),
        ...feeLineSubscriptions(feeLine),
      ],
    ),
    registerJobsFrom(
      'notifications',
      [DispatchWebhooks, DispatchSms, QueueArrivingSms],
      (webhooks: DispatchWebhooks, sms: DispatchSms, arriving: QueueArrivingSms) => [
        webhookDispatchJob(webhooks),
        smsDispatchJob(sms),
        arrivingSweepJob(arriving),
      ],
    ),
  ],
  // The merchant's webhook use cases, for the public merchant API v1 (package 104).
  exports: [
    SubscribeToWebhooks,
    ListWebhookSubscriptions,
    ChangeWebhookEventTypes,
    RotateWebhookSecret,
    DisableWebhookSubscription,
  ],
})
export class NotificationsModule {}

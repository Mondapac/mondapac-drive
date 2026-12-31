import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordDeliveryChange } from '../../application/use-cases/record-delivery-change.use-case';
import { DELIVERY_BOOKED, DELIVERY_CANCELLED, DELIVERY_STATUS_CHANGED } from '../../../delivery';
import { DISPATCH_DELIVERY_DELAYED } from './consumed-events';

/**
 * A status as the delivery API and the webhook body name it (`PICKED_UP`), from the event's
 * lower-case code (`picked-up`): the marketplace maps exactly these names (handoff 09b).
 */
export function apiStatus(code: string): string {
  return code.toUpperCase().replaceAll('-', '_');
}

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const DELIVERY_BOOKED_SUBSCRIBER = 'notifications.delivery-booked';
export const DELIVERY_STATUS_CHANGED_SUBSCRIBER = 'notifications.delivery-status-changed';
export const DELIVERY_CANCELLED_SUBSCRIBER = 'notifications.delivery-cancelled';
export const DELIVERY_DELAYED_SUBSCRIBER = 'notifications.delivery-delayed';

/** The status a `delivery.delayed` body names: not a lifecycle status, the delay itself. */
export const DELAYED_STATUS = 'DELAYED';

/**
 * Notifications' subscriptions to the delivery lifecycle (handoff 25): each event goes, with
 * the delivery and the Market's system context unchanged, to `RecordDeliveryChange`, which
 * queues the merchant's webhook calls and the recipient's SMS. A refusal throws, so the
 * delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function deliveryChangeSubscriptions(
  record: RecordDeliveryChange,
): RegisteredSubscription[] {
  const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);
  return [
    subscription({
      name: DELIVERY_BOOKED_SUBSCRIBER,
      event: DELIVERY_BOOKED,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.booked',
          occurredAt: event.occurredAt,
          deliveryId: event.payload.deliveryId,
          status: apiStatus(event.payload.status),
        });
        if (!result.ok) throw refused(DELIVERY_BOOKED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: DELIVERY_STATUS_CHANGED_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { reason } = event.payload;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.status-changed',
          occurredAt: event.occurredAt,
          deliveryId: event.payload.deliveryId,
          status: apiStatus(event.payload.status),
          previousStatus: apiStatus(event.payload.previousStatus),
          ...(reason === null ? {} : { reason }),
        });
        if (!result.ok) throw refused(DELIVERY_STATUS_CHANGED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: DELIVERY_CANCELLED_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.cancelled',
          occurredAt: event.occurredAt,
          deliveryId: event.payload.deliveryId,
          status: 'CANCELLED',
          previousStatus: apiStatus(event.payload.previousStatus),
          reason: event.payload.reason,
        });
        if (!result.ok) throw refused(DELIVERY_CANCELLED_SUBSCRIBER, result.error.code);
      },
    }),
    // The delay watch (handoff 96): the recipient's delayed SMS and the merchant's
    // `delivery.delayed` webhook, as dispatch's event names them.
    subscription({
      name: DELIVERY_DELAYED_SUBSCRIBER,
      event: DISPATCH_DELIVERY_DELAYED,
      async handle(event, delivery, context) {
        const { payload } = event;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.delayed',
          occurredAt: event.occurredAt,
          deliveryId: payload.deliveryId,
          status: DELAYED_STATUS,
          delay: {
            dueAt: payload.dueAt,
            predictedAt: payload.predictedAt,
            lateMinutes: payload.lateMinutes,
            notifyRecipient: payload.notifyRecipient,
            notifyMerchant: payload.notifyMerchant,
          },
        });
        if (!result.ok) throw refused(DELIVERY_DELAYED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

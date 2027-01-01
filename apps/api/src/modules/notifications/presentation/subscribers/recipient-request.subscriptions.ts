import { RECIPIENT_REQUEST_MADE } from '../../../feedback';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordDeliveryChange } from '../../application/use-cases/record-delivery-change.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const RECIPIENT_REQUEST_SUBSCRIBER = 'notifications.recipient-request';

/**
 * Notifications' subscription to feedback (handoff 95): the recipient's request for a new window
 * on the tracking page goes to the merchant's endpoints that want `delivery.recipient-request`,
 * with the request's id, kind and window (never the recipient's words). `status` is `REQUESTED`.
 * No SMS.
 */
export function recipientRequestSubscriptions(
  record: RecordDeliveryChange,
): RegisteredSubscription[] {
  return [
    subscription({
      name: RECIPIENT_REQUEST_SUBSCRIBER,
      event: RECIPIENT_REQUEST_MADE,
      async handle(event, delivery, context) {
        const { deliveryId, requestId, kind, windowStart, windowEnd } = event.payload;
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          type: 'delivery.recipient-request',
          occurredAt: event.occurredAt,
          deliveryId,
          status: 'REQUESTED',
          request: { id: requestId, kind, windowStart, windowEnd },
        });
        if (!result.ok) {
          throw new Error(`${RECIPIENT_REQUEST_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

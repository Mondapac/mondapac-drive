import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { FEE_LINE_RECORDED } from '../../../billing';
import type { RecordFeeLineNotice } from '../../application/use-cases/record-fee-line.use-case';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const FEE_LINE_RECORDED_SUBSCRIBER = 'notifications.fee-line-recorded';

/**
 * Notifications' subscription to billing's recorded fee lines (package 109): each goes to
 * `RecordFeeLineNotice`, which queues the merchant's `delivery.fee-line-recorded` calls. A
 * refusal throws, so the event is retried and, after its last attempt, dead-lettered with an
 * alert: a fee line the merchant was not told of is never dropped quietly.
 */
export function feeLineSubscriptions(record: RecordFeeLineNotice): RegisteredSubscription[] {
  return [
    subscription({
      name: FEE_LINE_RECORDED_SUBSCRIBER,
      event: FEE_LINE_RECORDED,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          delivery,
          eventId: event.eventId,
          occurredAt: event.occurredAt,
          feeLineId: event.payload.feeLineId,
        });
        if (!result.ok) {
          throw new Error(`${FEE_LINE_RECORDED_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

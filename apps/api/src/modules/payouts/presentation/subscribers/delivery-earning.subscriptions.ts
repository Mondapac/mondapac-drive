import { DELIVERY_STATUS_CHANGED } from '../../../delivery';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { AcknowledgeDeliveryStatus } from '../../application/use-cases/acknowledge-delivery-status.use-case';
import type { RecordDeliveryEarning } from '../../application/use-cases/record-delivery-earning.use-case';

/** The subscriber name: also the `handler` of `payouts.inbox`. */
export const DELIVERY_EARNING_SUBSCRIBER = 'payouts.delivery-earning';

/**
 * Payouts' subscription to delivery: a delivery that reaches `delivered` with a courier records
 * that courier's earning, once (the unit records the event in the inbox). Every other status is
 * acknowledged with nothing done: returning without a unit would leave the event unsettled, and
 * the dispatcher would retry and dead-letter it (package 59). A refusal throws, so the event is
 * retried and, after its last attempt, dead-lettered.
 */
export function deliveryEarningSubscriptions(
  recordEarning: RecordDeliveryEarning,
  acknowledge: AcknowledgeDeliveryStatus,
): RegisteredSubscription[] {
  return [
    subscription({
      name: DELIVERY_EARNING_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { deliveryId, status, courierId } = event.payload;
        if (status !== 'delivered' || courierId === null) {
          const acknowledged = await acknowledge.execute(context, { event: delivery });
          if (!acknowledged.ok) {
            throw new Error(`${DELIVERY_EARNING_SUBSCRIBER} refused: ${acknowledged.error.code}`);
          }
          return;
        }
        const result = await recordEarning.execute(context, {
          deliveryId,
          courierId,
          deliveredAt: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) {
          throw new Error(`${DELIVERY_EARNING_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

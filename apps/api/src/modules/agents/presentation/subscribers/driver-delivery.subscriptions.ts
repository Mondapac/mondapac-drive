import { DELIVERY_STATUS_CHANGED } from '../../../delivery';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordDriverDelivery } from '../../application/use-cases/driver-deliveries.use-case';

/** The subscriber name: also the `handler` of `agents.inbox`. */
export const DRIVER_DELIVERY_SUBSCRIBER = 'agents.driver-delivery';

/**
 * The hub's subscription to delivery: a delivery that reaches `delivered` with a courier counts
 * for the agent who recruited that driver, once (the unit records the event in the inbox).
 * Every other status is acknowledged with nothing done. A refusal (payouts has not recorded the
 * delivery yet, among others) throws, so the event is retried and, after its last attempt,
 * dead-lettered.
 */
export function driverDeliverySubscriptions(
  record: RecordDriverDelivery,
): RegisteredSubscription[] {
  return [
    subscription({
      name: DRIVER_DELIVERY_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { deliveryId, status, courierId } = event.payload;
        const counted = status === 'delivered' && courierId !== null;
        const result = await record.execute(context, {
          deliveryId: counted ? deliveryId : null,
          event: delivery,
        });
        if (!result.ok) {
          throw new Error(`${DRIVER_DELIVERY_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

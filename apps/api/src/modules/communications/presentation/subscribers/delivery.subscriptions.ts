import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_CANCELLED, DELIVERY_STATUS_CHANGED } from '../../../delivery';
import type { SyncMaskingSession } from '../../application/use-cases/maintenance.use-case';

/** The subscriber names: also the `handler` of `communications.inbox`. */
export const STATUS_SUBSCRIBER = 'communications.delivery-status-changed';
export const CANCELLED_SUBSCRIBER = 'communications.delivery-cancelled';

/**
 * The masking session follows its delivery: opened at assignment, closing after it ends. A
 * cancel is its own event. A refusal throws, so the event is retried and, at last, dead-lettered.
 */
export function deliverySubscriptions(sync: SyncMaskingSession): RegisteredSubscription[] {
  const run = async (
    name: string,
    deliveryId: string,
    delivery: Parameters<SyncMaskingSession['execute']>[1]['delivery'],
    context: Parameters<SyncMaskingSession['execute']>[0],
  ) => {
    const result = await sync.execute(context, { delivery, deliveryId });
    if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
  };
  return [
    subscription({
      name: STATUS_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      handle: (event, delivery, context) =>
        run(STATUS_SUBSCRIBER, event.payload.deliveryId, delivery, context),
    }),
    subscription({
      name: CANCELLED_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      handle: (event, delivery, context) =>
        run(CANCELLED_SUBSCRIBER, event.payload.deliveryId, delivery, context),
    }),
  ];
}

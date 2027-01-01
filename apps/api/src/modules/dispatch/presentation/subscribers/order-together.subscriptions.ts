import type { Id } from '@mondapac-drive/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { KeepOrderTogether } from '../../application/use-cases/keep-order-together.use-case';
import { DELIVERY_STATUS_CHANGED } from '../../../delivery';

/** The subscriber name: also the `handler` of `dispatch.inbox`. */
export const KEEP_ORDER_TOGETHER_SUBSCRIBER = 'dispatch.keep-order-together';

/**
 * Package 102: when a part of a multi-seller order is assigned, the other parts follow its
 * courier (the Market's consolidation mode decides). A refusal throws, so the delivery is retried.
 */
export function orderTogetherSubscriptions(keep: KeepOrderTogether): RegisteredSubscription[] {
  return [
    subscription({
      name: KEEP_ORDER_TOGETHER_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, _delivery, context) {
        const { payload } = event;
        if (payload.status !== 'assigned' || payload.courierId === undefined) return;
        const result = await keep.execute(context, {
          deliveryId: payload.deliveryId as Id<'Delivery'>,
          courierId: payload.courierId as Id<'Courier'>,
        });
        if (!result.ok) {
          throw new Error(`${KEEP_ORDER_TOGETHER_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

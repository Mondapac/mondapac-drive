import type { Id } from '@mondapac-drive/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { FollowRouteStop } from '../../application/use-cases/route-lifecycle.use-cases';
import { DELIVERY_CANCELLED, DELIVERY_STATUS_CHANGED } from '../../../delivery';

/** The subscriber names: also the `handler` of `dispatch.inbox`. */
export const FOLLOW_ROUTE_STATUS_SUBSCRIBER = 'dispatch.follow-route-status';
export const FOLLOW_ROUTE_CANCEL_SUBSCRIBER = 'dispatch.follow-route-cancel';

/**
 * The routes' subscriptions to the delivery lifecycle (handoff 65): each delivery event goes to
 * the route holding that delivery, if any. A refusal throws, so the delivery is retried.
 */
export function routeSubscriptions(follow: FollowRouteStop): RegisteredSubscription[] {
  return [
    subscription({
      name: FOLLOW_ROUTE_STATUS_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { payload } = event;
        const result = await follow.execute(context, {
          delivery,
          deliveryId: payload.deliveryId as Id<'Delivery'>,
          deliveryVersion: event.aggregateVersion,
          status: payload.status,
          previousStatus: payload.previousStatus,
          courierId: payload.courierId ?? null,
        });
        if (!result.ok) {
          throw new Error(`${FOLLOW_ROUTE_STATUS_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: FOLLOW_ROUTE_CANCEL_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      async handle(event, delivery, context) {
        const result = await follow.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId as Id<'Delivery'>,
          deliveryVersion: event.aggregateVersion,
          status: 'cancelled',
          previousStatus: 'cancelled',
          courierId: null,
        });
        if (!result.ok) {
          throw new Error(`${FOLLOW_ROUTE_CANCEL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

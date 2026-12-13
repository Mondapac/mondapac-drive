import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendMessagePush } from '../../application/use-cases/send-message-push.use-case';
import { DISPATCH_ROUTE_RELEASED, FLEET_COURIER_MESSAGED } from './consumed-events';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const MESSAGE_PUSH_SUBSCRIBER = 'notifications.message-push';
/** The subscriber that pushes a released route to its courier (handoff 65 follow-up). */
export const ROUTE_PUSH_SUBSCRIBER = 'notifications.route-push';

/**
 * A message fleet announced is pushed to the courier's devices (handoff 66): the message id
 * only. A refusal throws, so the delivery is retried through the inbox and, after its last
 * attempt, dead-lettered.
 */
export function messagePushSubscriptions(
  sendMessagePush: SendMessagePush,
): RegisteredSubscription[] {
  return [
    subscription({
      name: MESSAGE_PUSH_SUBSCRIBER,
      event: FLEET_COURIER_MESSAGED,
      async handle(event, delivery, context) {
        const result = await sendMessagePush.execute(context, {
          delivery,
          messageId: event.payload.messageId,
          courierId: event.payload.courierId,
        });
        if (!result.ok) throw new Error(`${MESSAGE_PUSH_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
    subscription({
      name: ROUTE_PUSH_SUBSCRIBER,
      event: DISPATCH_ROUTE_RELEASED,
      async handle(event, delivery, context) {
        const result = await sendMessagePush.execute(context, {
          delivery,
          kind: 'route',
          messageId: event.payload.routeId,
          courierId: event.payload.courierId,
        });
        if (!result.ok) throw new Error(`${ROUTE_PUSH_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
  ];
}

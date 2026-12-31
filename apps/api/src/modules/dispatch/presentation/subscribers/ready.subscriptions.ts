import type { Id } from '@mondapac-drive/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { ReleaseReadyJob } from '../../application/use-cases/release-ready-job.use-case';
import { DELIVERY_ORDER_READY } from '../../../delivery';

/** The subscriber's name: also the `handler` of `dispatch.inbox`. */
export const RELEASE_READY_SUBSCRIBER = 'dispatch.release-ready-job';

/**
 * Package 101: the seller's ready signal releases a job that ready gating held back. A refusal
 * throws, so the delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function readySubscriptions(release: ReleaseReadyJob): RegisteredSubscription[] {
  return [
    subscription({
      name: RELEASE_READY_SUBSCRIBER,
      event: DELIVERY_ORDER_READY,
      async handle(event, delivery, context) {
        const result = await release.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId as Id<'Delivery'>,
        });
        if (!result.ok) {
          throw new Error(`${RELEASE_READY_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

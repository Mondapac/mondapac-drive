import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_STATUS_CHANGED } from '../../../delivery';
import type {
  LearnFromHandover,
  RecordManualArrival,
} from '../../application/use-cases/learn.use-case';

/** The subscriber names: also the `handler` of `places.inbox`. */
export const LEARN_SUBSCRIBER = 'places.learn-from-handover';
export const ARRIVAL_SUBSCRIBER = 'places.record-manual-arrival';

/**
 * The delivery's progress as places reads it: a handover (picked up at the pickup, delivered at
 * the drop-off) teaches the pin; an arrival is compared with what the geofence saw.
 */
export function placesSubscriptions(
  learn: LearnFromHandover,
  arrivals: RecordManualArrival,
): RegisteredSubscription[] {
  return [
    subscription({
      name: LEARN_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { status, previousStatus, courierId, deliveryId } = event.payload;
        const stop =
          status === 'picked-up' && previousStatus === 'at-pickup'
            ? 'pickup'
            : status === 'delivered'
              ? 'dropoff'
              : null;
        if (stop === null || courierId === null) return;
        const result = await learn.execute(context, {
          delivery,
          deliveryId: deliveryId as Id<'Delivery'>,
          courierId,
          stop,
          at: Temporal.Instant.from(event.occurredAt),
        });
        if (!result.ok) throw new Error(`${LEARN_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
    subscription({
      name: ARRIVAL_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { status, courierId, deliveryId } = event.payload;
        const stop = status === 'at-pickup' ? 'pickup' : status === 'at-dropoff' ? 'dropoff' : null;
        if (stop === null || courierId === null) return;
        const result = await arrivals.execute(context, {
          delivery,
          deliveryId: deliveryId as Id<'Delivery'>,
          courierId,
          stop,
          at: Temporal.Instant.from(event.occurredAt),
        });
        if (!result.ok) throw new Error(`${ARRIVAL_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
  ];
}

import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_BOOKED, DELIVERY_STATUS_CHANGED } from '../../../delivery';
import { courierSuspended, courierWentOffline, courierWentOnline } from '../../../fleet';
import type { RecordFact } from '../../application/use-cases/record-facts.use-case';

/** The subscriber names: also the `handler` of `incentives.inbox`. */
export const DELIVERED_SUBSCRIBER = 'incentives.record-delivered';
export const BOOKED_SUBSCRIBER = 'incentives.record-booking';
export const ONLINE_SUBSCRIBER = 'incentives.record-online';
export const OFFLINE_SUBSCRIBER = 'incentives.record-offline';
export const SUSPENDED_SUBSCRIBER = 'incentives.record-suspended';

const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);

/**
 * Incentives' facts (handoff 98): delivered deliveries (every other status is handled with
 * nothing recorded, or the event would be retried), bookings for the demand map, and couriers'
 * time online for guaranteed minimums. A refusal throws, so the delivery is retried and, after
 * its last attempt, dead-lettered with an alert.
 */
export function factSubscriptions(record: RecordFact): RegisteredSubscription[] {
  return [
    subscription({
      name: DELIVERED_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { deliveryId, status, courierId } = event.payload;
        const result = await record.execute(
          context,
          status === 'delivered' && courierId !== undefined && courierId !== null
            ? { kind: 'delivered', deliveryId, courierId, at: event.occurredAt, event: delivery }
            : { kind: 'ignored', event: delivery },
        );
        if (!result.ok) throw refused(DELIVERED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: BOOKED_SUBSCRIBER,
      event: DELIVERY_BOOKED,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          kind: 'booked',
          deliveryId: event.payload.deliveryId,
          at: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) throw refused(BOOKED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: ONLINE_SUBSCRIBER,
      event: courierWentOnline,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          kind: 'online',
          courierId: event.payload.courierId,
          at: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) throw refused(ONLINE_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: OFFLINE_SUBSCRIBER,
      event: courierWentOffline,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          kind: 'offline',
          courierId: event.payload.courierId,
          at: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) throw refused(OFFLINE_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: SUSPENDED_SUBSCRIBER,
      event: courierSuspended,
      async handle(event, delivery, context) {
        const result = await record.execute(
          context,
          event.payload.wasOnline
            ? {
                kind: 'offline',
                courierId: event.payload.courierId,
                at: event.occurredAt,
                event: delivery,
              }
            : { kind: 'ignored', event: delivery },
        );
        if (!result.ok) throw refused(SUSPENDED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

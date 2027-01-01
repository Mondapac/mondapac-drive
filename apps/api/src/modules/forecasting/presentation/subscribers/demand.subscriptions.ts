import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_BOOKED, DELIVERY_CANCELLED } from '../../../delivery';
import type {
  RecordBooking,
  RecordCancellation,
} from '../../application/use-cases/record-demand.use-case';

/** The subscriber names: also the `handler` of `forecasting.inbox`. */
export const BOOKED_SUBSCRIBER = 'forecasting.record-booking';
export const CANCELLED_SUBSCRIBER = 'forecasting.record-cancellation';

const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);

/**
 * Forecasting's demand counts (handoff 100): delivery's bookings (with a scheduled booking's
 * window start) and cancellations. A refusal throws, so the delivery is retried and, after its
 * last attempt, dead-lettered with an alert.
 */
export function demandSubscriptions(
  booking: RecordBooking,
  cancellation: RecordCancellation,
): RegisteredSubscription[] {
  return [
    subscription({
      name: BOOKED_SUBSCRIBER,
      event: DELIVERY_BOOKED,
      async handle(event, delivery, context) {
        const { deliveryId, windowStart } = event.payload;
        const result = await booking.execute(context, {
          delivery,
          deliveryId,
          ...(windowStart === undefined || windowStart === null ? {} : { windowStart }),
        });
        if (!result.ok) throw refused(BOOKED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: CANCELLED_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      async handle(event, delivery, context) {
        const result = await cancellation.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
        });
        if (!result.ok) throw refused(CANCELLED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

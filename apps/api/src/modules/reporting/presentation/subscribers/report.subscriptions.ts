import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_BOOKED, DELIVERY_CANCELLED, DELIVERY_STATUS_CHANGED } from '../../../delivery';
import type {
  RecordCourierCost,
  RecordDeliveryFacts,
  RecordDispatchFacts,
} from '../../application/use-cases/record-facts.use-case';
import {
  DISPATCH_COURIER_ASSIGNED,
  DISPATCH_COURIER_ASSIGNED_V1,
  DISPATCH_JOB_EXHAUSTED,
  DISPATCH_OFFER_SENT,
} from './consumed-events';

/** The subscriber names: also the `handler` of `reporting.inbox`. */
export const BOOKED_SUBSCRIBER = 'reporting.record-delivery-booked';
export const STATUS_SUBSCRIBER = 'reporting.record-delivery-status';
export const CANCELLED_SUBSCRIBER = 'reporting.record-delivery-cancelled';
export const OFFER_SENT_SUBSCRIBER = 'reporting.record-offer-sent';
export const ASSIGNED_SUBSCRIBER = 'reporting.record-courier-assigned';
/** The same, for `dispatch.courier-assigned.v1` written before the upgrade (package 80). */
export const ASSIGNED_V1_SUBSCRIBER = 'reporting.record-courier-assigned-v1';
export const EXHAUSTED_SUBSCRIBER = 'reporting.record-job-exhausted';
export const COST_SUBSCRIBER = 'reporting.record-courier-cost';

const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);

/**
 * Reporting's read model (package 71): delivery's bookings, status changes and cancellations
 * (each makes reporting read the delivery's current facts), dispatch's offers, assignments and
 * exhausted jobs, and, for a delivered delivery, the courier pay payouts recorded. A refusal
 * throws, so the delivery is retried and, after its last attempt, dead-lettered with an alert.
 */
export function reportSubscriptions(
  facts: RecordDeliveryFacts,
  dispatch: RecordDispatchFacts,
  cost: RecordCourierCost,
): RegisteredSubscription[] {
  return [
    subscription({
      name: BOOKED_SUBSCRIBER,
      event: DELIVERY_BOOKED,
      async handle(event, delivery, context) {
        const result = await facts.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
        });
        if (!result.ok) throw refused(BOOKED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: STATUS_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const result = await facts.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
        });
        if (!result.ok) throw refused(STATUS_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: CANCELLED_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      async handle(event, delivery, context) {
        const result = await facts.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          cancelReason: event.payload.reason,
        });
        if (!result.ok) throw refused(CANCELLED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: COST_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        if (event.payload.status !== 'delivered') return;
        const result = await cost.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
        });
        if (!result.ok) throw refused(COST_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: OFFER_SENT_SUBSCRIBER,
      event: DISPATCH_OFFER_SENT,
      async handle(event, delivery, context) {
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          change: { kind: 'offer-sent', round: event.payload.round },
        });
        if (!result.ok) throw refused(OFFER_SENT_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: ASSIGNED_SUBSCRIBER,
      event: DISPATCH_COURIER_ASSIGNED,
      async handle(event, delivery, context) {
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          change: { kind: 'assigned', method: event.payload.method },
        });
        if (!result.ok) throw refused(ASSIGNED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: ASSIGNED_V1_SUBSCRIBER,
      event: DISPATCH_COURIER_ASSIGNED_V1,
      async handle(event, delivery, context) {
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          change: { kind: 'assigned', method: event.payload.method },
        });
        if (!result.ok) throw refused(ASSIGNED_V1_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: EXHAUSTED_SUBSCRIBER,
      event: DISPATCH_JOB_EXHAUSTED,
      async handle(event, delivery, context) {
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          change: { kind: 'exhausted', rounds: event.payload.rounds },
        });
        if (!result.ok) throw refused(EXHAUSTED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

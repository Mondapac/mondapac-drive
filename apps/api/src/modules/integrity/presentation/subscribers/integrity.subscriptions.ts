import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_STATUS_CHANGED } from '../../../delivery';
import type {
  RecordDelivered,
  RecordDispatch,
  RecordFailed,
} from '../../application/use-cases/record-signals.use-case';
import { DISPATCH_COURIER_ASSIGNED, DISPATCH_OFFER_DECLINED } from './consumed-events';

/** The subscriber names: also the `handler` of `integrity.inbox`. */
export const DELIVERED_SUBSCRIBER = 'integrity.check-delivered';
export const FAILED_SUBSCRIBER = 'integrity.check-failed';
export const DECLINED_SUBSCRIBER = 'integrity.record-declined';
export const ASSIGNED_SUBSCRIBER = 'integrity.check-assigned';

const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);

/**
 * Integrity's detectors on delivery's and dispatch's events (handoff 99): a delivered delivery's
 * trail, a failed delivery's address, declined offers and boosted assignments. Every other
 * event is acknowledged with nothing done. A refusal throws, so the event is retried and, after
 * its last attempt, dead-lettered.
 */
export function integritySubscriptions(
  delivered: RecordDelivered,
  failed: RecordFailed,
  dispatch: RecordDispatch,
): RegisteredSubscription[] {
  return [
    subscription({
      name: DELIVERED_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { status, courierId, deliveryId } = event.payload;
        if (status !== 'delivered' || courierId === null) return;
        const result = await delivered.execute(context, {
          delivery,
          deliveryId,
          courierId,
          deliveredAt: event.occurredAt,
        });
        if (!result.ok) throw refused(DELIVERED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: FAILED_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const { status, courierId, deliveryId } = event.payload;
        if (status !== 'delivery-failed' || courierId === null) return;
        const result = await failed.execute(context, { delivery, deliveryId, courierId });
        if (!result.ok) throw refused(FAILED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: DECLINED_SUBSCRIBER,
      event: DISPATCH_OFFER_DECLINED,
      async handle(event, delivery, context) {
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          courierId: event.payload.courierId,
          change: { kind: 'declined' },
        });
        if (!result.ok) throw refused(DECLINED_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: ASSIGNED_SUBSCRIBER,
      event: DISPATCH_COURIER_ASSIGNED,
      async handle(event, delivery, context) {
        const boost = event.payload.boostPercent;
        const result = await dispatch.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId,
          courierId: event.payload.courierId,
          change: { kind: 'assigned', boosted: boost !== null && boost !== undefined && boost > 0 },
        });
        if (!result.ok) throw refused(ASSIGNED_SUBSCRIBER, result.error.code);
      },
    }),
  ];
}

import type { Id } from '@mondapac-drive/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { DELIVERY_BOOKED, DELIVERY_STATUS_CHANGED } from '../../../delivery';
import type {
  RecordDeliveryBooked,
  RecordDeliveryProgress,
  RecordOfferEvent,
} from '../../application/use-cases/track-activity.use-case';
import type { OfferOutcome } from '../../domain/delivery-activity';
import {
  DISPATCH_OFFER_ACCEPTED,
  DISPATCH_OFFER_DECLINED,
  DISPATCH_OFFER_EXPIRED,
  DISPATCH_OFFER_SENT,
  DISPATCH_OFFER_WITHDRAWN,
} from './consumed-events';

/** The subscriber names: also the `handler` of `fleet.inbox`. */
export const BOOKED_ACTIVITY_SUBSCRIBER = 'fleet.track-delivery-booked';
export const STATUS_ACTIVITY_SUBSCRIBER = 'fleet.track-delivery-progress';
export const OFFER_SENT_SUBSCRIBER = 'fleet.track-offer-sent';
export const OFFER_ACCEPTED_SUBSCRIBER = 'fleet.track-offer-accepted';
export const OFFER_DECLINED_SUBSCRIBER = 'fleet.track-offer-declined';
export const OFFER_EXPIRED_SUBSCRIBER = 'fleet.track-offer-expired';
export const OFFER_WITHDRAWN_SUBSCRIBER = 'fleet.track-offer-withdrawn';

const refused = (name: string, code: string) => new Error(`${name} refused: ${code}`);

/**
 * Fleet's read model of courier performance (handoff 66): delivery's bookings and status changes
 * and dispatch's offer events, each handed with its delivery and the Market's system context to a
 * `system` use case that handles it once. A refusal throws, so the delivery is retried and, after
 * its last attempt, dead-lettered with an alert. These subscribers are separate from
 * `fleet.follow-delivery-status`, which keeps the courier's open jobs.
 */
export function activitySubscriptions(
  booked: RecordDeliveryBooked,
  progress: RecordDeliveryProgress,
  offers: RecordOfferEvent,
): RegisteredSubscription[] {
  const offer =
    (name: string, kind: 'sent' | OfferOutcome) =>
    async (
      event: {
        readonly aggregateId: string;
        readonly occurredAt: Parameters<RecordOfferEvent['execute']>[1]['occurredAt'];
        readonly payload: { readonly courierId: string };
      },
      delivery: Parameters<RegisteredSubscription['handle']>[1],
      context: SubscriberContext,
    ) => {
      const result = await offers.execute(context, {
        delivery,
        offerId: event.aggregateId,
        courierAccountId: event.payload.courierId,
        kind,
        occurredAt: event.occurredAt,
      });
      if (!result.ok) throw refused(name, result.error.code);
    };
  return [
    subscription({
      name: BOOKED_ACTIVITY_SUBSCRIBER,
      event: DELIVERY_BOOKED,
      async handle(event, delivery, context) {
        const result = await booked.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId as Id<'Delivery'>,
          promisedEnd: event.payload.windowEnd ?? null,
          occurredAt: event.occurredAt,
        });
        if (!result.ok) throw refused(BOOKED_ACTIVITY_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: STATUS_ACTIVITY_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        const result = await progress.execute(context, {
          delivery,
          deliveryId: event.payload.deliveryId as Id<'Delivery'>,
          version: event.aggregateVersion,
          status: event.payload.status,
          courierAccountId: event.payload.courierId ?? null,
          occurredAt: event.occurredAt,
        });
        if (!result.ok) throw refused(STATUS_ACTIVITY_SUBSCRIBER, result.error.code);
      },
    }),
    subscription({
      name: OFFER_SENT_SUBSCRIBER,
      event: DISPATCH_OFFER_SENT,
      handle: offer(OFFER_SENT_SUBSCRIBER, 'sent'),
    }),
    subscription({
      name: OFFER_ACCEPTED_SUBSCRIBER,
      event: DISPATCH_OFFER_ACCEPTED,
      handle: offer(OFFER_ACCEPTED_SUBSCRIBER, 'accepted'),
    }),
    subscription({
      name: OFFER_DECLINED_SUBSCRIBER,
      event: DISPATCH_OFFER_DECLINED,
      handle: offer(OFFER_DECLINED_SUBSCRIBER, 'declined'),
    }),
    subscription({
      name: OFFER_EXPIRED_SUBSCRIBER,
      event: DISPATCH_OFFER_EXPIRED,
      handle: offer(OFFER_EXPIRED_SUBSCRIBER, 'expired'),
    }),
    subscription({
      name: OFFER_WITHDRAWN_SUBSCRIBER,
      event: DISPATCH_OFFER_WITHDRAWN,
      handle: offer(OFFER_WITHDRAWN_SUBSCRIBER, 'withdrawn'),
    }),
  ];
}

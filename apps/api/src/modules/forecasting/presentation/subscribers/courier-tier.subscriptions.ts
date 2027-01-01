import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordCourierTier } from '../../application/use-cases/record-courier-tier.use-case';
import { INCENTIVES_COURIER_TIER_CHANGED } from './incentives-contract';

/** The subscriber name: also the `handler` of `forecasting.inbox`. */
export const COURIER_TIER_SUBSCRIBER = 'forecasting.record-courier-tier';

/** A courier's tier from incentives (handoff 98), kept for earlier open-shift booking. */
export function courierTierSubscriptions(record: RecordCourierTier): RegisteredSubscription[] {
  return [
    subscription({
      name: COURIER_TIER_SUBSCRIBER,
      event: INCENTIVES_COURIER_TIER_CHANGED,
      async handle(event, delivery, context) {
        const result = await record.execute(context, {
          courierId: event.payload.courierId,
          rank: event.payload.rank,
          changedAt: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) throw new Error(`${COURIER_TIER_SUBSCRIBER} refused: ${result.error.code}`);
      },
    }),
  ];
}

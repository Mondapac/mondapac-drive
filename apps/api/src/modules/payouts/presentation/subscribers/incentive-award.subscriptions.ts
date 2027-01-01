import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordIncentiveAward } from '../../application/use-cases/record-incentive-award.use-case';
import { INCENTIVES_AWARD_GRANTED } from './incentives-contract';

/** The subscriber name: also the `handler` of `payouts.inbox`. */
export const INCENTIVE_AWARD_SUBSCRIBER = 'payouts.incentive-award';

/**
 * Payouts' subscription to incentives (handoff 98): a granted award is credited to the courier's
 * balance once. A refusal throws, so the event is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function incentiveAwardSubscriptions(
  recordAward: RecordIncentiveAward,
): RegisteredSubscription[] {
  return [
    subscription({
      name: INCENTIVE_AWARD_SUBSCRIBER,
      event: INCENTIVES_AWARD_GRANTED,
      async handle(event, delivery, context) {
        const { awardId, courierId, amount } = event.payload;
        const result = await recordAward.execute(context, {
          awardId,
          courierId,
          amountMinor: amount,
          grantedAt: event.occurredAt,
          event: delivery,
        });
        if (!result.ok) {
          throw new Error(`${INCENTIVE_AWARD_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

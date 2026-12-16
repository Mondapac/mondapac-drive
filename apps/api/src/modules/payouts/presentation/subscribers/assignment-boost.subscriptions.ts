import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { RecordAssignmentBoost } from '../../application/use-cases/record-assignment-boost.use-case';
import { DISPATCH_COURIER_ASSIGNED } from './dispatch-contract';

/** The subscriber name: also the `handler` of `payouts.inbox`. */
export const ASSIGNMENT_BOOST_SUBSCRIBER = 'payouts.assignment-boost';

/**
 * Payouts' subscription to dispatch: every assignment is remembered with the pay boost it
 * carries, its instant and the job's version, once (the unit records the event in the inbox). A refusal throws, so the event is retried and, after its
 * last attempt, dead-lettered.
 */
export function assignmentBoostSubscriptions(
  recordBoost: RecordAssignmentBoost,
): RegisteredSubscription[] {
  return [
    subscription({
      name: ASSIGNMENT_BOOST_SUBSCRIBER,
      event: DISPATCH_COURIER_ASSIGNED,
      async handle(event, delivery, context) {
        const { deliveryId, courierId, boostPercent, boostCapMinor } = event.payload;
        const result = await recordBoost.execute(context, {
          deliveryId,
          courierId,
          boostPercent: boostPercent ?? null,
          boostCapMinor: boostCapMinor ?? null,
          assignedAt: event.occurredAt,
          assignmentVersion: event.aggregateVersion,
          event: delivery,
        });
        if (!result.ok) {
          throw new Error(`${ASSIGNMENT_BOOST_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}

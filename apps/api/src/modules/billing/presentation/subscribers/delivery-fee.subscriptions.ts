import {
  DELIVERY_CANCELLED,
  DELIVERY_CREDIT_REQUESTED,
  DELIVERY_STATUS_CHANGED,
} from '../../../delivery';
import { INCIDENT_CREDIT_APPROVED } from './incidents-contract';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type {
  RecordCancellationFee,
  RecordCredit,
  RecordDeliveryFee,
  RecordedLine,
} from '../../application/use-cases/record-fee-lines.use-case';
import type { Result } from '@mondapac-drive/shared-kernel';

/** The subscribers' names: also the `handler` of `billing.inbox`. */
export const DELIVERY_FEE_SUBSCRIBER = 'billing.delivery-fee';
export const CANCELLATION_FEE_SUBSCRIBER = 'billing.cancellation-fee';
export const CREDIT_SUBSCRIBER = 'billing.credit';
export const INCIDENT_CREDIT_SUBSCRIBER = 'billing.incident-credit';

/** A refusal throws, so the event is retried and, after its last attempt, dead-lettered. */
function settled(name: string, result: Result<RecordedLine, { readonly code: string }>): void {
  if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
}

/**
 * Billing's subscriptions to delivery (package 67): a delivered or returned delivery bills its
 * booked fee, a cancelled one the Market's share of it, a credit request a negative line. Each
 * is recorded once (the unit records the event in the inbox); an event that bills nothing is
 * acknowledged so it is settled rather than retried.
 */
export function deliveryFeeSubscriptions(
  fee: RecordDeliveryFee,
  cancellation: RecordCancellationFee,
  credit: RecordCredit,
): RegisteredSubscription[] {
  return [
    subscription({
      name: DELIVERY_FEE_SUBSCRIBER,
      event: DELIVERY_STATUS_CHANGED,
      async handle(event, delivery, context) {
        settled(
          DELIVERY_FEE_SUBSCRIBER,
          await fee.execute(context, {
            event: delivery,
            eventId: event.eventId,
            occurredAt: event.occurredAt,
            deliveryId: event.payload.deliveryId,
            status: event.payload.status,
          }),
        );
      },
    }),
    subscription({
      name: CANCELLATION_FEE_SUBSCRIBER,
      event: DELIVERY_CANCELLED,
      async handle(event, delivery, context) {
        settled(
          CANCELLATION_FEE_SUBSCRIBER,
          await cancellation.execute(context, {
            event: delivery,
            eventId: event.eventId,
            occurredAt: event.occurredAt,
            deliveryId: event.payload.deliveryId,
            previousStatus: event.payload.previousStatus,
          }),
        );
      },
    }),
    subscription({
      name: CREDIT_SUBSCRIBER,
      event: DELIVERY_CREDIT_REQUESTED,
      async handle(event, delivery, context) {
        settled(
          CREDIT_SUBSCRIBER,
          await credit.execute(context, {
            event: delivery,
            eventId: event.eventId,
            occurredAt: event.occurredAt,
            deliveryId: event.payload.deliveryId,
            requestId: event.payload.requestId,
            amount: BigInt(event.payload.amount),
          }),
        );
      },
    }),
    // Handoff 92: an incident's approved credit to the merchant, booked like a credit request
    // under the credit's own id (one credit line per delivery; capped at what was billed).
    subscription({
      name: INCIDENT_CREDIT_SUBSCRIBER,
      event: INCIDENT_CREDIT_APPROVED,
      async handle(event, delivery, context) {
        settled(
          INCIDENT_CREDIT_SUBSCRIBER,
          await credit.execute(context, {
            event: delivery,
            eventId: event.eventId,
            occurredAt: event.occurredAt,
            deliveryId: event.payload.deliveryId,
            requestId: event.payload.creditId,
            amount: BigInt(event.payload.amount),
          }),
        );
      },
    }),
  ];
}

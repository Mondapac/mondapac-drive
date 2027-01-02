import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The dispatch events integrity consumes (handoff 99), declared here as dispatch publishes them:
// dispatch's entry point exports only its module. The contracts test
// (test/contracts/integrity-consumed-events.contract.spec.ts) holds each one equal to the entry
// of the checked-in event catalogue snapshot, so a change on the publisher's side fails CI.

const VEHICLES = ['bicycle', 'motorbike', 'car', 'van'] as const;

export const DISPATCH_OFFER_DECLINED = defineEvent({
  type: 'dispatch.offer-declined.v1',
  aggregateType: 'dispatch-offer',
  payload: {
    jobId: eventField.id(),
    deliveryId: eventField.id(),
    courierId: eventField.id(),
  },
});

export const DISPATCH_COURIER_ASSIGNED = defineEvent({
  type: 'dispatch.courier-assigned.v2',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    vehicle: eventField.enumOf(VEHICLES),
    method: eventField.enumOf(['offer', 'manual', 'direct'] as const),
    previousCourierId: eventField.optional(eventField.id()),
    boostPercent: eventField.optional(eventField.integer()),
    boostCapMinor: eventField.optional(eventField.integer()),
  },
});

export const CONSUMED_DISPATCH_EVENTS = [
  DISPATCH_OFFER_DECLINED,
  DISPATCH_COURIER_ASSIGNED,
] as const;

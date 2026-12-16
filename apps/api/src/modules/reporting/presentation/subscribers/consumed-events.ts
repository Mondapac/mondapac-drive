import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The dispatch events reporting consumes (package 71), declared here as dispatch publishes them:
// dispatch's entry point exports only its module. Only the type and the fields matter to the
// dispatcher's decoding; the contracts test (test/contracts/reporting-consumed-events.contract.spec.ts)
// holds each one equal to the entry of the checked-in event catalogue snapshot, so a change on
// the publisher's side fails CI.

const VEHICLES = ['bicycle', 'motorbike', 'car', 'van'] as const;

export const DISPATCH_OFFER_SENT = defineEvent({
  type: 'dispatch.offer-sent.v1',
  aggregateType: 'dispatch-offer',
  payload: {
    jobId: eventField.id(),
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    round: eventField.integer(),
    expiresAt: eventField.instant(),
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

/**
 * The version dispatch published before smart dispatch (Hassan M1, package 80). Remove a
 * release later.
 */
export const DISPATCH_COURIER_ASSIGNED_V1 = defineEvent({
  type: 'dispatch.courier-assigned.v1',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    vehicle: eventField.enumOf(VEHICLES),
    method: eventField.enumOf(['offer', 'manual'] as const),
    previousCourierId: eventField.optional(eventField.id()),
  },
});

export const DISPATCH_JOB_EXHAUSTED = defineEvent({
  type: 'dispatch.job-exhausted.v1',
  aggregateType: 'dispatch-job',
  payload: { deliveryId: eventField.id(), rounds: eventField.integer() },
});

export const CONSUMED_DISPATCH_EVENTS = [
  DISPATCH_OFFER_SENT,
  DISPATCH_COURIER_ASSIGNED,
  DISPATCH_COURIER_ASSIGNED_V1,
  DISPATCH_JOB_EXHAUSTED,
] as const;

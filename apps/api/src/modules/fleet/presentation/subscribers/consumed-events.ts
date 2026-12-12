import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The dispatch events fleet consumes for the performance read model (handoff 66), declared here as
// dispatch publishes them: dispatch imports fleet (its pool of couriers), so fleet cannot import
// dispatch without a cycle. Only the type and the fields matter to the dispatcher's decoding; the
// contracts test (test/contracts/fleet-consumed-events.contract.spec.ts) holds each one equal to
// the entry of the checked-in event catalogue snapshot, so a change on the publisher's side fails
// CI. The offer id is the envelope's aggregate id.

const answeredFields = {
  jobId: eventField.id(),
  deliveryId: eventField.id(),
  courierId: eventField.id(),
};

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

export const DISPATCH_OFFER_ACCEPTED = defineEvent({
  type: 'dispatch.offer-accepted.v1',
  aggregateType: 'dispatch-offer',
  payload: { ...answeredFields },
});

export const DISPATCH_OFFER_DECLINED = defineEvent({
  type: 'dispatch.offer-declined.v1',
  aggregateType: 'dispatch-offer',
  payload: { ...answeredFields },
});

export const DISPATCH_OFFER_EXPIRED = defineEvent({
  type: 'dispatch.offer-expired.v1',
  aggregateType: 'dispatch-offer',
  payload: { ...answeredFields },
});

export const DISPATCH_OFFER_WITHDRAWN = defineEvent({
  type: 'dispatch.offer-withdrawn.v1',
  aggregateType: 'dispatch-offer',
  payload: { ...answeredFields },
});

export const CONSUMED_DISPATCH_OFFER_EVENTS = [
  DISPATCH_OFFER_SENT,
  DISPATCH_OFFER_ACCEPTED,
  DISPATCH_OFFER_DECLINED,
  DISPATCH_OFFER_EXPIRED,
  DISPATCH_OFFER_WITHDRAWN,
] as const;

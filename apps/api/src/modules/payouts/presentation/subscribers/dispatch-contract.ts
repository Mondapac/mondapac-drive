import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The dispatch event payouts consumes, declared here as dispatch publishes it: payouts does not
// import dispatch (dispatch imports payouts for the offer quote, and a module graph has no
// cycles). The contracts test (test/contracts/payouts-consumed-events.contract.spec.ts) holds it
// equal to the entry of the checked-in event catalogue snapshot, so a change on dispatch's side
// fails CI here.

export const DISPATCH_COURIER_ASSIGNED = defineEvent({
  type: 'dispatch.courier-assigned.v2',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    vehicle: eventField.enumOf(['bicycle', 'motorbike', 'car', 'van'] as const),
    method: eventField.enumOf(['offer', 'manual', 'direct'] as const),
    previousCourierId: eventField.optional(eventField.id()),
    boostPercent: eventField.optional(eventField.integer()),
    boostCapMinor: eventField.optional(eventField.integer()),
  },
});

export const CONSUMED_DISPATCH_EVENTS = [DISPATCH_COURIER_ASSIGNED] as const;

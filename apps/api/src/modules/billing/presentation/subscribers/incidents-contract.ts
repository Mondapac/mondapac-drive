import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The incidents event billing consumes (handoff 92), declared here as incidents publishes it:
// billing does not import incidents (incidents imports billing for the credit room, and a module
// graph has no cycles). The contracts test (test/contracts/billing-consumed-events.contract.spec.ts)
// holds it equal to the entry of the checked-in event catalogue snapshot.

export const INCIDENT_CREDIT_APPROVED = defineEvent({
  type: 'incidents.credit-approved.v1',
  aggregateType: 'incident-credit',
  payload: {
    creditId: eventField.id(),
    incidentId: eventField.id(),
    deliveryId: eventField.id(),
    merchantId: eventField.id(),
    amount: eventField.integer(),
  },
});

export const CONSUMED_INCIDENTS_EVENTS = [INCIDENT_CREDIT_APPROVED] as const;

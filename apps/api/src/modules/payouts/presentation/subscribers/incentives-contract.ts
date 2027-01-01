import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The incentives event payouts consumes, declared here as incentives publishes it: payouts does
// not import incentives (incentives imports payouts for delivery pay, and a module graph has no
// cycles). The contracts test (test/contracts/payouts-consumed-events.contract.spec.ts) holds it
// equal to the entry of the checked-in event catalogue snapshot.

export const INCENTIVES_AWARD_GRANTED = defineEvent({
  type: 'incentives.award-granted.v1',
  aggregateType: 'incentive-award',
  payload: {
    awardId: eventField.id(),
    campaignId: eventField.id(),
    courierId: eventField.id(),
    amount: eventField.integer(),
  },
});

export const CONSUMED_INCENTIVES_EVENTS = [INCENTIVES_AWARD_GRANTED] as const;

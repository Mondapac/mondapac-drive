import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The facts incentives publishes through its outbox (handoff 98).

/**
 * An award was granted while incentives is on: payouts credits the courier's balance once, as
 * a `bonus` adjustment. `amount` is minor units of the Market's settlement currency (the kernel's
 * event vocabulary has no currency kind; payouts reads its own). Shadow awards publish nothing.
 */
export const awardGranted = defineEvent({
  type: 'incentives.award-granted.v1',
  aggregateType: 'incentive-award',
  payload: {
    awardId: eventField.id(),
    campaignId: eventField.id(),
    courierId: eventField.id(),
    amount: eventField.integer(),
  },
});

/**
 * A courier's tier changed (by completed deliveries only), while incentives is on and tiers are
 * switched on: forecasting lets higher tiers take new open shifts earlier.
 */
export const courierTierChanged = defineEvent({
  type: 'incentives.courier-tier-changed.v1',
  aggregateType: 'courier-tier',
  payload: {
    courierId: eventField.id(),
    rank: eventField.integer(),
  },
});

export const INCENTIVES_EVENTS = [awardGranted, courierTierChanged] as const;

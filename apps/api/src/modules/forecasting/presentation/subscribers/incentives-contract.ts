import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The incentives event forecasting consumes, declared here as incentives publishes it:
// forecasting does not import incentives (incentives imports forecasting for the demand map, and
// a module graph has no cycles). The contracts test holds it equal to the checked-in event
// catalogue snapshot.

export const INCENTIVES_COURIER_TIER_CHANGED = defineEvent({
  type: 'incentives.courier-tier-changed.v1',
  aggregateType: 'courier-tier',
  payload: { courierId: eventField.id(), rank: eventField.integer() },
});

export const CONSUMED_INCENTIVES_EVENTS = [INCENTIVES_COURIER_TIER_CHANGED] as const;

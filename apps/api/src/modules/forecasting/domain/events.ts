import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The facts forecasting publishes through its outbox (handoff 98's follow-up of 100).

/**
 * A new open shift was offered to one gig courier of its area: notifications pushes "New open
 * shift" to the courier's devices. One event per courier, each its own offer (a fresh id at
 * version 1); ids only.
 */
export const openShiftOffered = defineEvent({
  type: 'forecasting.open-shift-offered.v1',
  aggregateType: 'open-shift-offer',
  payload: { openShiftId: eventField.id(), courierId: eventField.id() },
});

export const FORECASTING_EVENTS = [openShiftOffered] as const;

import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';

// The dispatch and identity events notifications consumes for courier push, declared here as
// their modules publish them: notifications imports neither module (dispatch's index exports its
// Nest module only; identity's events are an untyped list). Only the type and the fields matter
// to the dispatcher's decoding; the contracts test
// (test/contracts/notifications-consumed-events.contract.spec.ts) holds each one equal to the
// entry of the checked-in event catalogue snapshot, so a change on the publisher's side fails CI.

/** One offer dispatch sent to a courier; the offer id is the envelope's aggregate id. */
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

/**
 * An operator messaged a courier (fleet): ids only. `courierId` is the identity account id; the
 * message id is the envelope's aggregate id.
 */
export const FLEET_COURIER_MESSAGED = defineEvent({
  type: 'fleet.courier-messaged.v1',
  aggregateType: 'courier-message',
  payload: { messageId: eventField.id(), courierId: eventField.id() },
});

/** A planned route was released to its courier (dispatch, handoff 65): ids and a count. */
export const DISPATCH_ROUTE_RELEASED = defineEvent({
  type: 'dispatch.route-released.v1',
  aggregateType: 'dispatch-route',
  payload: { routeId: eventField.id(), courierId: eventField.id(), stops: eventField.integer() },
});

/**
 * A new open shift was offered to one gig courier (forecasting, handoff 98's follow-up of 100):
 * ids only, one event per courier.
 */
export const FORECASTING_OPEN_SHIFT_OFFERED = defineEvent({
  type: 'forecasting.open-shift-offered.v1',
  aggregateType: 'open-shift-offer',
  payload: { openShiftId: eventField.id(), courierId: eventField.id() },
});

/** An account was disabled: every session of it was revoked. */
export const IDENTITY_ACCOUNT_DISABLED = defineEvent({
  type: 'identity.account-disabled.v1',
  aggregateType: 'account',
  // v1 names the populations it was published with; the agent population records no v1 event.
  payload: {
    accountId: eventField.id(),
    population: eventField.enumOf(['admin', 'merchant', 'courier'] as const),
  },
});

/** A password was replaced: every session (a reset) or every other one (a change) was revoked. */
export const IDENTITY_PASSWORD_CHANGED = defineEvent({
  type: 'identity.account-password-changed.v1',
  aggregateType: 'account',
  payload: {
    accountId: eventField.id(),
    cause: eventField.enumOf(['reset', 'change'] as const),
  },
});

/** The holder signed out every other session of the account. */
export const IDENTITY_OTHER_SESSIONS_SIGNED_OUT = defineEvent({
  type: 'identity.account-other-sessions-signed-out.v1',
  aggregateType: 'account',
  payload: { accountId: eventField.id() },
});

/**
 * The delay watch predicts a delivery late (dispatch, handoff 96): the times and whom to tell
 * (the recipient by SMS, the merchant by `delivery.delayed` webhook), each once per delivery.
 */
export const DISPATCH_DELIVERY_DELAYED = defineEvent({
  type: 'dispatch.delivery-delayed.v1',
  aggregateType: 'dispatch-eta-watch',
  payload: {
    deliveryId: eventField.id(),
    dueAt: eventField.instant(),
    predictedAt: eventField.instant(),
    lateMinutes: eventField.integer(),
    notifyRecipient: eventField.boolean(),
    notifyMerchant: eventField.boolean(),
  },
});

export const CONSUMED_PUSH_EVENTS = [
  DISPATCH_OFFER_SENT,
  FLEET_COURIER_MESSAGED,
  DISPATCH_ROUTE_RELEASED,
  FORECASTING_OPEN_SHIFT_OFFERED,
  IDENTITY_ACCOUNT_DISABLED,
  IDENTITY_PASSWORD_CHANGED,
  IDENTITY_OTHER_SESSIONS_SIGNED_OUT,
] as const;

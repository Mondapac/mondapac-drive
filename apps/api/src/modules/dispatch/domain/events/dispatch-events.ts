import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';
import { VEHICLE_TYPES } from '../courier';
import { DECLINE_REASONS } from '../smart-dispatch';

// The dispatch module's events (platform persistence design 5.3). An offer is its own aggregate
// (version 1 when sent, 2 when it is answered, expires or is withdrawn), so that one wave can
// send several offers in one change; the job's events carry the job's version.

export const OFFER_SENT = defineEvent({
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

export const OFFER_ACCEPTED = defineEvent({
  type: 'dispatch.offer-accepted.v1',
  aggregateType: 'dispatch-offer',
  payload: { jobId: eventField.id(), deliveryId: eventField.id(), courierId: eventField.id() },
});

export const OFFER_DECLINED = defineEvent({
  type: 'dispatch.offer-declined.v1',
  aggregateType: 'dispatch-offer',
  payload: { jobId: eventField.id(), deliveryId: eventField.id(), courierId: eventField.id() },
});

export const OFFER_EXPIRED = defineEvent({
  type: 'dispatch.offer-expired.v1',
  aggregateType: 'dispatch-offer',
  payload: { jobId: eventField.id(), deliveryId: eventField.id(), courierId: eventField.id() },
});

/** Another courier took the delivery, a dispatcher assigned it, or it was cancelled. */
export const OFFER_WITHDRAWN = defineEvent({
  type: 'dispatch.offer-withdrawn.v1',
  aggregateType: 'dispatch-offer',
  payload: { jobId: eventField.id(), deliveryId: eventField.id(), courierId: eventField.id() },
});

/**
 * A courier has the delivery: by accepting an offer, assigned by a dispatcher, or given directly
 * to an employee in shift (`direct`, handoff 80). An accepted offer with a pay boost names it.
 */
export const COURIER_ASSIGNED = defineEvent({
  type: 'dispatch.courier-assigned.v2',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    vehicle: eventField.enumOf(VEHICLE_TYPES),
    method: eventField.enumOf(['offer', 'manual', 'direct'] as const),
    previousCourierId: eventField.optional(eventField.id()),
    boostPercent: eventField.optional(eventField.integer()),
    boostCapMinor: eventField.optional(eventField.integer()),
  },
});

/**
 * An employee declined a direct assignment with a reason (handoff 80): the delivery goes back to
 * dispatching and dispatch looks for another courier.
 */
export const ASSIGNMENT_DECLINED = defineEvent({
  type: 'dispatch.assignment-declined.v1',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    reason: eventField.enumOf(DECLINE_REASONS),
  },
});

/**
 * Superseded by v2 (smart dispatch, handoff 80): no longer published, still registered so that
 * events written before the upgrade are delivered (Hassan M1, package 80). Remove a release later.
 */
export const COURIER_ASSIGNED_V1 = defineEvent({
  type: 'dispatch.courier-assigned.v1',
  aggregateType: 'dispatch-job',
  payload: {
    deliveryId: eventField.id(),
    courierId: eventField.id(),
    vehicle: eventField.enumOf(VEHICLE_TYPES),
    method: eventField.enumOf(['offer', 'manual'] as const),
    previousCourierId: eventField.optional(eventField.id()),
  },
});

/** Every round went unanswered: a dispatcher must assign the delivery by hand. */
export const JOB_EXHAUSTED = defineEvent({
  type: 'dispatch.job-exhausted.v1',
  aggregateType: 'dispatch-job',
  payload: { deliveryId: eventField.id(), rounds: eventField.integer() },
});

/**
 * A planned route was released to its courier (handoff 65, by a dispatcher or at cut-off): every
 * delivery on it is now assigned to them. Ids and a count only; notifications pushes the courier.
 */
export const ROUTE_RELEASED = defineEvent({
  type: 'dispatch.route-released.v1',
  aggregateType: 'dispatch-route',
  payload: { routeId: eventField.id(), courierId: eventField.id(), stops: eventField.integer() },
});

/**
 * The delay watch (handoff 96) predicts a delivery late and the Market tells the recipient
 * (SMS with the new time) or the merchant (`delivery.delayed` webhook), each at most once per
 * delivery. Ids, times and minutes only; notifications reads the contact itself. The aggregate
 * is the delivery's watch; its version counts the notices so far.
 */
export const DELIVERY_DELAYED = defineEvent({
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

export const DISPATCH_EVENTS = [
  OFFER_SENT,
  OFFER_ACCEPTED,
  OFFER_DECLINED,
  OFFER_EXPIRED,
  OFFER_WITHDRAWN,
  COURIER_ASSIGNED,
  COURIER_ASSIGNED_V1,
  ASSIGNMENT_DECLINED,
  JOB_EXHAUSTED,
  ROUTE_RELEASED,
  DELIVERY_DELAYED,
] as const;

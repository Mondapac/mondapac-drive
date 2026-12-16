import type { Temporal } from '@mondapac-drive/shared-kernel';

// Reporting's read model (package 71): one row of facts per delivery, kept from delivery's events
// (each event makes reporting read the delivery's current facts, so the order the events arrive
// in does not matter: a fact from an older version never replaces a newer one), one row of
// dispatch facts per delivery from dispatch's events, and the courier pay of a delivered delivery
// from payouts. Nothing about the recipient: the drop-off's suburb only. Pure.

export const DELIVERY_MODES = ['on_demand', 'scheduled'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const TEMPERATURES = ['ambient', 'chilled', 'frozen'] as const;
export type Temperature = (typeof TEMPERATURES)[number];

export const REPORT_STATUSES = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** Why a delivery failed at the door: a dispatcher's code, or the courier app's own words. */
export const FAILURE_REASONS = [
  'recipient-not-home',
  'wrong-address',
  'recipient-refused',
  'no-safe-place',
  'damaged',
  'other',
  'courier-reported',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const CANCEL_REASONS = ['merchant-cancelled', 'operator-cancelled'] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/** One delivery as the report counts it. */
export interface DeliveryFact {
  readonly deliveryId: string;
  /** The delivery's aggregate version these facts were read at. */
  readonly deliveryVersion: number;
  readonly number: number | null;
  readonly merchantId: string;
  /** The pickup's contact name: a marketplace seller. */
  readonly sellerName: string;
  readonly serviceAreaCode: string;
  readonly dropoffSuburb: string | null;
  readonly mode: DeliveryMode;
  readonly temperature: Temperature;
  readonly vehicle: string;
  readonly bookedAt: Temporal.Instant;
  readonly windowEnd: Temporal.Instant | null;
  readonly status: ReportStatus;
  readonly courierId: string | null;
  readonly dispatchOpenedAt: Temporal.Instant | null;
  readonly assignedAt: Temporal.Instant | null;
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  readonly failedAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly failureReason: FailureReason | null;
  readonly cancelReason: CancelReason | null;
  readonly coldBreach: boolean;
  /** What the merchant pays, tax included, minor units of `currency`. */
  readonly feeMinor: number;
  readonly currency: string;
}

/** How dispatch found a courier for one delivery. */
export interface DispatchFact {
  readonly deliveryId: string;
  /** Offers sent, every round and courier counted. */
  readonly offersSent: number;
  /** The highest round an offer went out in. */
  readonly rounds: number;
  /** The round of the offer the courier who carries it accepted; null when assigned by hand. */
  readonly acceptedRound: number | null;
  readonly assignMethod: 'offer' | 'manual' | 'direct' | null;
  /** Every round went unanswered at least once. */
  readonly exhausted: boolean;
}

/** What one delivered delivery cost in courier pay, tax not included. */
export interface CourierCost {
  readonly deliveryId: string;
  readonly amountMinor: number;
  readonly currency: string;
}

/**
 * The facts to store after reading the delivery: the read, unless the stored row is of the same
 * or a newer version (undefined: nothing to write). A cancel reason, which only the cancel event
 * carries, is kept from the stored row when the read has none.
 */
export function nextDeliveryFact(
  current: DeliveryFact | undefined,
  read: DeliveryFact,
): DeliveryFact | undefined {
  if (current === undefined) return read;
  const cancelReason = read.cancelReason ?? current.cancelReason;
  if (read.deliveryVersion < current.deliveryVersion) return undefined;
  if (read.deliveryVersion === current.deliveryVersion) {
    return cancelReason === current.cancelReason ? undefined : { ...current, cancelReason };
  }
  return { ...read, cancelReason };
}

const emptyDispatch = (deliveryId: string): DispatchFact => ({
  deliveryId,
  offersSent: 0,
  rounds: 0,
  acceptedRound: null,
  assignMethod: null,
  exhausted: false,
});

/** An offer went out in `round`. */
export function withOfferSent(
  current: DispatchFact | undefined,
  deliveryId: string,
  round: number,
): DispatchFact {
  const fact = current ?? emptyDispatch(deliveryId);
  return { ...fact, offersSent: fact.offersSent + 1, rounds: Math.max(fact.rounds, round) };
}

/**
 * A courier was assigned: by an accepted offer (of the latest round seen), by a dispatcher, or
 * directly to an employee by smart dispatch. A later assignment (a reassignment) replaces an
 * earlier one.
 */
export function withAssignment(
  current: DispatchFact | undefined,
  deliveryId: string,
  method: 'offer' | 'manual' | 'direct',
): DispatchFact {
  const fact = current ?? emptyDispatch(deliveryId);
  return {
    ...fact,
    assignMethod: method,
    acceptedRound: method === 'offer' ? Math.max(fact.rounds, 1) : null,
  };
}

/** Every round of the job went unanswered. */
export function withExhausted(
  current: DispatchFact | undefined,
  deliveryId: string,
  rounds: number,
): DispatchFact {
  const fact = current ?? emptyDispatch(deliveryId);
  return { ...fact, exhausted: true, rounds: Math.max(fact.rounds, rounds) };
}

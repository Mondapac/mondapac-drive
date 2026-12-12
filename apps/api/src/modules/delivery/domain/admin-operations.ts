import { Temporal } from '@mondapac-drive/shared-kernel';
import { applyDeliveryEvent, type DeliveryState, type Stop } from './delivery';
import { BEFORE_PICKUP, isFinal, type DeliveryStatus } from './delivery-status';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings } from './market-settings';
import { needsColdChain } from './parcel';

// What an operator or dispatcher does to one delivery from the panel (package 64): edit the
// drop-off before pickup, mark a delivery failed at the door, send the courier back for another
// attempt, start the return to the merchant, and the promise and lateness the list shows.

/** Why a delivery failed at the door, as a dispatcher picks it (stored as the history reason). */
export const FAILURE_REASONS = [
  'recipient-not-home',
  'wrong-address',
  'recipient-refused',
  'no-safe-place',
  'damaged',
  'other',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

/** The kinds of entry on a delivery's operations timeline. */
export const ACTIVITY_KINDS = [
  'note',
  'dropoff-edited',
  'marked-failed',
  'reattempt-started',
  'return-started',
  'booked-again',
  'credit-requested',
  'proof-viewed',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** How much of a delivery's fee a credit note asks back. */
export const CREDIT_SHARES = ['full', 'half', 'cold-chain'] as const;
export type CreditShare = (typeof CREDIT_SHARES)[number];

/** The drop-off fields an admin may change after booking. Absent fields stay as they are. */
export interface DropoffChanges {
  readonly contactName?: string;
  readonly contactPhone?: string;
  /** An empty string removes the notes. */
  readonly notes?: string;
}

/** The names of the fields a change really changes (no value: the timeline keeps no phone). */
export function changedFields(stop: Stop, changes: DropoffChanges): (keyof DropoffChanges)[] {
  const fields: (keyof DropoffChanges)[] = [];
  if (changes.contactName !== undefined && changes.contactName !== stop.contactName) {
    fields.push('contactName');
  }
  if (changes.contactPhone !== undefined && changes.contactPhone !== stop.contactPhone) {
    fields.push('contactPhone');
  }
  if (changes.notes !== undefined && changes.notes !== (stop.notes ?? '')) fields.push('notes');
  return fields;
}

/**
 * The delivery with its drop-off contact or notes changed, one version on, while the courier
 * does not have the parcel yet (`delivery.edit-after-pickup` after). The address and its point
 * stay: a new address would change the price, so it is a new booking ("book again"). A change
 * that changes nothing is refused (`delivery.nothing-changed`).
 */
export function editDropoff(delivery: DeliveryState, changes: DropoffChanges): DeliveryState {
  if (!BEFORE_PICKUP.includes(delivery.status)) {
    throw new DeliveryDomainError(
      'delivery.edit-after-pickup',
      'The drop-off can be changed only before the courier picks up the parcel',
    );
  }
  const fields = changedFields(delivery.dropoff, changes);
  if (fields.length === 0) {
    throw new DeliveryDomainError('delivery.nothing-changed', 'The drop-off is already so');
  }
  const { notes: oldNotes, ...stop } = delivery.dropoff;
  const notes = changes.notes === undefined ? oldNotes : changes.notes.trim();
  const dropoff: Stop = {
    ...stop,
    contactName: changes.contactName?.trim() ?? stop.contactName,
    contactPhone: changes.contactPhone?.trim() ?? stop.contactPhone,
    ...(notes === undefined || notes === '' ? {} : { notes }),
  };
  return { ...delivery, dropoff, version: delivery.version + 1 };
}

/**
 * A dispatcher marks the delivery failed at the door: only once the courier has the parcel. The
 * history keeps the reason code alone, since the merchant and the courier read the history; the
 * dispatcher's note goes on the admin-only timeline (Hassan, package 64 M1).
 */
export function markFailed(
  delivery: DeliveryState,
  reason: FailureReason,
  at: Temporal.Instant,
  settings: Pick<MarketDeliverySettings, 'coldChain'>,
): DeliveryState {
  return applyDeliveryEvent(delivery, { type: 'delivery_failed', reason }, at, settings);
}

/** The timeline text of a failure: the reason code, and the dispatcher's note after it. */
export function failureEntry(reason: FailureReason, note: string | undefined): string {
  const text = note?.trim();
  return text ? `${reason}: ${text}` : reason;
}

/** The time the delivery was promised by: the window's end, or booking plus the Market's promise. */
export function promisedBy(
  delivery: Pick<DeliveryState, 'window' | 'createdAt'>,
  settings: Pick<MarketDeliverySettings, 'promise'>,
): Temporal.Instant {
  return (
    delivery.window?.end ?? delivery.createdAt.add({ minutes: settings.promise.onDemandMinutes })
  );
}

/**
 * Whether a delivery is late against its promise: a delivered one that arrived after it, or one
 * still under way (not final) past it. A cancelled or returned delivery is never late.
 */
export function isLate(
  status: DeliveryStatus,
  promise: Temporal.Instant,
  deliveredAt: Temporal.Instant | undefined,
  now: Temporal.Instant,
): boolean {
  if (status === 'DELIVERED') {
    return deliveredAt !== undefined && Temporal.Instant.compare(deliveredAt, promise) > 0;
  }
  if (isFinal(status)) return false;
  return Temporal.Instant.compare(now, promise) > 0;
}

/** The instant the delivery was delivered, from its history. */
export function deliveredAt(
  delivery: Pick<DeliveryState, 'history'>,
): Temporal.Instant | undefined {
  return delivery.history.find((entry) => entry.type === 'delivered')?.at;
}

/** The amount a credit note asks back, in minor units of the delivery's currency. */
export function creditAmount(delivery: Pick<DeliveryState, 'quote'>, share: CreditShare): bigint {
  const total = delivery.quote.total.amount;
  switch (share) {
    case 'full':
      return total;
    case 'half':
      return total / 2n;
    case 'cold-chain':
      return delivery.quote.breakdown.coldChain.amount;
  }
}

/** A credit note for the cold-chain fee only makes sense when the parcel paid one. */
export function assertCreditShare(delivery: DeliveryState, share: CreditShare): void {
  if (share === 'cold-chain' && !needsColdChain(delivery.parcel.temperature)) {
    throw new DeliveryDomainError(
      'credit.no-cold-chain-fee',
      'The delivery paid no cold-chain fee',
    );
  }
  if (creditAmount(delivery, share) <= 0n) {
    throw new DeliveryDomainError('credit.nothing-to-credit', 'Nothing to credit');
  }
}

/** The merchant reference of a delivery booked again: the original's, with `-R<n>`. */
export function rebookedReference(original: string, n: number): string {
  const suffix = `-R${n}`;
  return `${original.slice(0, 128 - suffix.length)}${suffix}`;
}

/** The list's search as the panel gives it: days are days in the Market's time zone. */
export interface DeliverySearchQuery {
  readonly merchantId?: string;
  readonly courierId?: string;
  readonly text?: string;
  readonly seller?: string;
  /** Booked on or after this day. */
  readonly bookedFrom?: Temporal.PlainDate;
  /** Booked on or before this day. */
  readonly bookedTo?: Temporal.PlainDate;
  /** A scheduled window that starts on this day. */
  readonly scheduledOn?: Temporal.PlainDate;
}

/** The start of a day in a time zone. */
const startOf = (day: Temporal.PlainDate, timezone: string): Temporal.Instant =>
  day.toZonedDateTime({ timeZone: timezone }).toInstant();

/** Text a LIKE pattern takes literally: lower case, trimmed, without `%`, `_` and `\`. */
export function likeText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value
    .replace(/[%_\\]/g, '')
    .trim()
    .toLowerCase();
  return text === '' ? undefined : text;
}

/** The search of a query: days turned into instants in the Market's zone, text made literal. */
export function searchFor(
  query: DeliverySearchQuery,
  timezone: string,
): {
  merchantId?: string;
  courierId?: string;
  text?: string;
  seller?: string;
  bookedFrom?: Temporal.Instant;
  bookedTo?: Temporal.Instant;
  windowFrom?: Temporal.Instant;
  windowTo?: Temporal.Instant;
} {
  const text = likeText(query.text);
  const seller = likeText(query.seller);
  return {
    ...(query.merchantId === undefined ? {} : { merchantId: query.merchantId }),
    ...(query.courierId === undefined ? {} : { courierId: query.courierId }),
    ...(text === undefined ? {} : { text }),
    ...(seller === undefined ? {} : { seller }),
    ...(query.bookedFrom === undefined ? {} : { bookedFrom: startOf(query.bookedFrom, timezone) }),
    ...(query.bookedTo === undefined
      ? {}
      : { bookedTo: startOf(query.bookedTo.add({ days: 1 }), timezone) }),
    ...(query.scheduledOn === undefined
      ? {}
      : {
          windowFrom: startOf(query.scheduledOn, timezone),
          windowTo: startOf(query.scheduledOn.add({ days: 1 }), timezone),
        }),
  };
}

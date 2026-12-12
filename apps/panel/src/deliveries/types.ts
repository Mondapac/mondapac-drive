// The delivery admin API's answers added in package 64: the list row with its number, seller,
// promise and lateness; the tab counts; and the detail with proof photos and the timeline.

import type { Delivery, DeliveryStatus, DeliverySummary } from '../ops/types.ts';

/** One row of `GET delivery/admin/deliveries`. */
export interface DeliveryRow extends DeliverySummary {
  /** The Market's readable number ("#1042"); null only for a delivery older than numbering. */
  readonly number: number | null;
  readonly attempt: number;
  /** The pickup contact: the marketplace seller. */
  readonly sellerName?: string;
  readonly dropoffSuburb?: string;
  readonly promisedBy: string;
  readonly late: boolean;
  readonly deliveredAt: string | null;
}

export interface DeliveryRowPage {
  readonly items: readonly DeliveryRow[];
  readonly next: string | null;
}

/** `GET delivery/admin/deliveries/counts`: deliveries per status and needing attention. */
export interface DeliveryCounts {
  readonly byStatus: Partial<Record<DeliveryStatus, number>>;
  readonly attention: number;
}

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

/** One entry of the internal timeline: who did what, when, with an optional text. */
export interface ActivityEntry {
  readonly id: string;
  readonly kind: ActivityKind;
  readonly body: string | null;
  readonly authorAccountId: string;
  readonly createdAt: string;
}

/** `GET delivery/admin/deliveries/:id`. */
export interface DeliveryDetailBody extends Delivery {
  /** The delivery's version: a drop-off edit sends it back to refuse a stale change. */
  readonly version: number;
  readonly number: number | null;
  readonly attempt: number;
  readonly promisedBy: string;
  readonly late: boolean;
  /** The parcel's cold-chain limit; null for an ambient parcel. */
  readonly coldChainLimitCelsius: number | null;
  readonly proofPhotos: readonly { readonly id: string; readonly createdAt: string }[];
  readonly activity: readonly ActivityEntry[];
}

/** The keys of the package 64 commands; each one is a hint, the API checks again. */
export const OPERATIONS_PERMISSION = {
  manage: 'delivery.delivery.manage',
  proofView: 'delivery.proof.view',
  creditRequest: 'delivery.credit.request',
  smsResend: 'notifications.recipient-sms.resend',
  linkIssue: 'tracking.link.issue',
} as const;

export const FAILURE_REASONS = [
  'recipient-not-home',
  'wrong-address',
  'recipient-refused',
  'no-safe-place',
  'damaged',
  'other',
] as const;

export const CREDIT_SHARES = ['full', 'half', 'cold-chain'] as const;

/** Statuses before the courier has the parcel: the drop-off can still change. */
/** Statuses after which the parcel will not arrive, so a copy may be booked (API: REBOOKABLE). */
export const REBOOKABLE: ReadonlySet<DeliveryStatus> = new Set([
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
]);

export const BEFORE_PICKUP: ReadonlySet<DeliveryStatus> = new Set([
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
]);

/** "#1042", or the reference's short form for a delivery older than numbering. */
export function deliveryLabel(row: {
  readonly number: number | null;
  readonly externalReference: string;
}): string {
  return row.number === null ? row.externalReference : `#${row.number}`;
}

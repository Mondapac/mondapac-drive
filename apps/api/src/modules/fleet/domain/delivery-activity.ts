import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import { FleetDomainError } from './errors';

/**
 * What fleet knows of one delivery's courier work (handoff 66), kept from delivery's events: the
 * courier who carries it now, when they were given it, when they picked up and delivered, and the
 * promised window end. A reassignment resets the times to the new courier. Pickup and drop
 * seconds and `onTime` are kept so the reads are SQL aggregates.
 */
export interface DeliveryActivity {
  readonly deliveryId: Id<'Delivery'>;
  /** The identity account of the courier who carries it now; absent when nobody does. */
  readonly courierAccountId?: string;
  readonly assignedAt?: Temporal.Instant;
  readonly pickedUpAt?: Temporal.Instant;
  readonly deliveredAt?: Temporal.Instant;
  readonly failedAt?: Temporal.Instant;
  readonly promisedEnd?: Temporal.Instant;
  readonly pickupSeconds?: number;
  readonly dropSeconds?: number;
  /** Delivered at or before the promised end; set once both are known. */
  readonly onTime?: boolean;
  /** The last delivery aggregate version of a status event applied. */
  readonly statusVersion: number;
  /** Counts the writes of the row: its optimistic lock. */
  readonly revision: number;
  readonly createdAt: Temporal.Instant;
}

/** How a dispatch offer ended. */
export const OFFER_OUTCOMES = ['accepted', 'declined', 'expired', 'withdrawn'] as const;
export type OfferOutcome = (typeof OFFER_OUTCOMES)[number];

/** Bookings in one UTC hour. */
export interface DemandHour {
  readonly hourStart: Temporal.Instant;
  readonly bookings: number;
}

/** Retention of the read model (days, days, weeks). */
export const ACTIVITY_RETENTION_DAYS = 90;
export const DEMAND_RETENTION_WEEKS = 8;

const MS_PER_HOUR = 3_600_000;

/** The start of the UTC hour that holds `at`. */
export function hourStartOf(at: Temporal.Instant): number {
  return Math.floor(at.epochMilliseconds / MS_PER_HOUR) * MS_PER_HOUR;
}

const secondsBetween = (from: Temporal.Instant, to: Temporal.Instant): number =>
  Math.max(0, Math.floor((to.epochMilliseconds - from.epochMilliseconds) / 1000));

const onTimeOf = (
  deliveredAt: Temporal.Instant | undefined,
  promisedEnd: Temporal.Instant | undefined,
): boolean | undefined =>
  deliveredAt === undefined || promisedEnd === undefined
    ? undefined
    : deliveredAt.epochMilliseconds <= promisedEnd.epochMilliseconds;

/** The booking's promise (the window end). Answers `current` itself when nothing changes. */
export function applyBooked(
  current: DeliveryActivity | undefined,
  event: {
    readonly deliveryId: Id<'Delivery'>;
    readonly promisedEnd: Temporal.Instant | null;
    readonly occurredAt: Temporal.Instant;
  },
): DeliveryActivity | undefined {
  if (event.promisedEnd === null) return current;
  if (current?.promisedEnd !== undefined) return current;
  const base: DeliveryActivity = current ?? {
    deliveryId: event.deliveryId,
    statusVersion: 0,
    revision: 0,
    createdAt: event.occurredAt,
  };
  const onTime = onTimeOf(base.deliveredAt, event.promisedEnd);
  return {
    ...base,
    promisedEnd: event.promisedEnd,
    ...(onTime === undefined ? {} : { onTime }),
    revision: base.revision + 1,
  };
}

/** One delivery status change. */
export interface StatusReport {
  readonly deliveryId: Id<'Delivery'>;
  /** The event's aggregate version. */
  readonly version: number;
  /** Delivery's lower-case status code after the change. */
  readonly status: string;
  /** The courier after the change; null when nobody carries the delivery. */
  readonly courierAccountId: string | null;
  readonly occurredAt: Temporal.Instant;
}

/**
 * Applies a status change: the courier who carries the delivery after it (a different one
 * starts again from this event), then what the status says (picked up, delivered, failed). An
 * event at or below the applied version changes nothing (`current` is answered itself); once
 * delivered, the courier and the times are final.
 */
export function applyStatus(
  current: DeliveryActivity | undefined,
  report: StatusReport,
): DeliveryActivity {
  if (!Number.isInteger(report.version) || report.version < 1) {
    throw new FleetDomainError('fleet.activity.version-invalid', 'A delivery version is 1 or more');
  }
  if (current !== undefined && report.version <= current.statusVersion) return current;
  const base: DeliveryActivity = current ?? {
    deliveryId: report.deliveryId,
    statusVersion: 0,
    revision: 0,
    createdAt: report.occurredAt,
  };
  let next: DeliveryActivity = {
    ...base,
    statusVersion: report.version,
    revision: base.revision + 1,
  };
  const final = base.deliveredAt !== undefined;
  const courier = report.courierAccountId ?? undefined;
  const changedCourier = !final && courier !== base.courierAccountId;
  if (changedCourier) {
    next = {
      deliveryId: next.deliveryId,
      ...(courier === undefined
        ? {}
        : { courierAccountId: courier, assignedAt: report.occurredAt }),
      ...(base.promisedEnd === undefined ? {} : { promisedEnd: base.promisedEnd }),
      statusVersion: next.statusVersion,
      revision: next.revision,
      createdAt: base.createdAt,
    };
  }
  if (next.courierAccountId === undefined) return next;
  const known = changedCourier ? undefined : next.assignedAt;
  if (report.status === 'picked-up' && next.pickedUpAt === undefined) {
    next = {
      ...next,
      pickedUpAt: report.occurredAt,
      ...(known === undefined ? {} : { pickupSeconds: secondsBetween(known, report.occurredAt) }),
    };
  } else if (report.status === 'delivered' && next.deliveredAt === undefined) {
    const onTime = onTimeOf(report.occurredAt, next.promisedEnd);
    next = {
      ...next,
      deliveredAt: report.occurredAt,
      ...(next.pickedUpAt === undefined
        ? {}
        : { dropSeconds: secondsBetween(next.pickedUpAt, report.occurredAt) }),
      ...(onTime === undefined ? {} : { onTime }),
    };
  } else if (report.status === 'delivery-failed' && next.failedAt === undefined) {
    next = { ...next, failedAt: report.occurredAt };
  }
  return next;
}

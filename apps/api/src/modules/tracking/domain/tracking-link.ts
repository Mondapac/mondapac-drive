import { err, ok, Temporal, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { LivePosition } from './live-position';
import {
  phaseOf,
  showsCourierToCustomer,
  type TrackedDelivery,
  type TrackedStatus,
  type TrackingPhase,
} from './tracked-delivery';
import type { TrackingSettings } from './tracking-settings';
import type { VehicleType } from './vehicle';

/**
 * A customer tracking link. Only the hash of its token is stored; the token itself is shown once,
 * to the caller that issued it. A link ends at `expiresAt` or when its delivery ends.
 */
export interface TrackingLink {
  readonly tokenHash: string;
  readonly deliveryId: Id<'Delivery'>;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

export function issueTrackingLink(
  settings: TrackingSettings,
  deliveryId: Id<'Delivery'>,
  tokenHash: string,
  now: Temporal.Instant,
): TrackingLink {
  return {
    tokenHash,
    deliveryId,
    createdAt: now,
    expiresAt: now.add({ hours: settings.trackingLinkTtlHours }),
  };
}

/**
 * What the recipient's page shows once the delivery has ended (package 54): the outcome only,
 * never anything of the courier.
 */
export type FinalPhase = 'delivered' | 'not_delivered' | 'cancelled';

/** The phase a tracking link shows: a running phase, or the outcome once it has ended. */
export type CustomerPhase = Exclude<TrackingPhase, 'ended'> | FinalPhase;

/**
 * Everything a tracking link shows: the phase and the merchant's order reference; from
 * assignment until drop-off the courier's first name and the vehicle; from pickup until
 * drop-off the ETA and the courier's position rounded to about 11 metres. Never the courier's
 * id, surname, phone or trail, the addresses or anything else of the delivery. Once the
 * delivery has ended, the outcome and the reference only.
 */
export interface CustomerView {
  readonly phase: CustomerPhase;
  readonly reference?: string;
  readonly courierFirstName?: string;
  readonly vehicle?: VehicleType;
  readonly etaSeconds?: number;
  readonly courier?: {
    readonly lat: number;
    readonly lng: number;
    readonly recordedAt: Temporal.Instant;
  };
}

const FINAL_PHASES: ReadonlySet<CustomerPhase> = new Set([
  'delivered',
  'not_delivered',
  'cancelled',
]);

/** Whether the page shows an outcome: nothing changes after it, so the live channel closes. */
export function isFinalPhase(phase: CustomerPhase): phase is FinalPhase {
  return FINAL_PHASES.has(phase);
}

/** The outcome of an ended delivery: delivered, cancelled, or not delivered (failed, returned). */
export function finalPhaseOf(status: TrackedStatus): FinalPhase {
  if (status === 'DELIVERED') return 'delivered';
  if (status === 'CANCELLED') return 'cancelled';
  return 'not_delivered';
}

export type LinkRefusal =
  { readonly code: 'tracking.link-not-found' } | { readonly code: 'tracking.link-expired' };

/** Four decimal places: about 11 metres, enough to watch a courier approach. */
const roundCoordinate = (value: number): number => Math.round(value * 10_000) / 10_000;

/** Whether the link is still open at `now`; checked before anything of the delivery is read. */
export function checkLinkOpen(
  link: TrackingLink,
  now: Temporal.Instant,
): Result<TrackingLink, LinkRefusal> {
  if (Temporal.Instant.compare(now, link.expiresAt) >= 0) {
    return err({ code: 'tracking.link-expired' });
  }
  return ok(link);
}

/**
 * Whether the customer may see the courier's position: not while the courier also carries
 * another delivery past pickup, since the courier may then be at that other customer's door
 * (security review of tracking, M3). The ETA is still shown.
 */
export function mayShowCourierPosition(
  delivery: TrackedDelivery,
  courierDeliveries: readonly TrackedDelivery[],
): boolean {
  return !courierDeliveries.some(
    (other) =>
      other.deliveryId !== delivery.deliveryId &&
      other.endedAt === undefined &&
      showsCourierToCustomer(phaseOf(other.status)),
  );
}

export function customerView(
  delivery: TrackedDelivery,
  courier: LivePosition | undefined,
  etaSeconds: number | undefined,
  showPosition = true,
): Result<CustomerView, LinkRefusal> {
  const reference = delivery.reference === undefined ? {} : { reference: delivery.reference };
  const phase: TrackingPhase = phaseOf(delivery.status);
  if (phase === 'ended' || delivery.endedAt !== undefined) {
    return ok({ phase: finalPhaseOf(delivery.status), ...reference });
  }
  if (phase === 'awaiting_courier') return ok({ phase, ...reference });
  const carried = {
    ...reference,
    ...(delivery.courierId !== undefined && delivery.courierFirstName !== undefined
      ? { courierFirstName: delivery.courierFirstName }
      : {}),
    ...(delivery.courierId !== undefined && delivery.vehicle !== undefined
      ? { vehicle: delivery.vehicle }
      : {}),
  };
  if (!showsCourierToCustomer(phase)) return ok({ phase, ...carried });
  // Only the assigned courier's position, never another courier's.
  const shown = courier !== undefined && courier.courierId === delivery.courierId;
  return ok({
    phase,
    ...carried,
    ...(shown && etaSeconds !== undefined ? { etaSeconds } : {}),
    ...(shown && showPosition
      ? {
          courier: {
            lat: roundCoordinate(courier.point.lat),
            lng: roundCoordinate(courier.point.lng),
            recordedAt: courier.recordedAt,
          },
        }
      : {}),
  });
}

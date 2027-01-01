import type { GeoPoint, Id } from '@mondapac-drive/shared-kernel';
import { DeliveryDomainError } from './errors';
import { straightLineMetres } from './geo-distance';

// Multi-seller orders (package 102): one customer order with parts from several sellers is booked
// as one delivery per pickup, each naming the merchant's order (`orderReference`). The parts of
// one order end at the same customer; dispatch keeps them with one courier while the Market's
// mode is `on` (`shadow` only counts them).

export const CONSOLIDATION_MODES = ['off', 'shadow', 'on'] as const;
export type ConsolidationMode = (typeof CONSOLIDATION_MODES)[number];

/** Config `delivery.consolidation`. */
export interface ConsolidationSettings {
  readonly mode: ConsolidationMode;
  /** The most pickups (deliveries) one order takes. */
  readonly maxPickups: number;
  /** The drop-offs of one order lie within this many metres of the first one's. */
  readonly maxDropoffGapMetres: number;
}

export const NO_CONSOLIDATION: ConsolidationSettings = Object.freeze({
  mode: 'off',
  maxPickups: 4,
  maxDropoffGapMetres: 150,
});

/** A part of an order already booked, still open (not delivered, returned or cancelled). */
export interface OrderPart {
  readonly deliveryId: Id<'Delivery'>;
  readonly dropoff: GeoPoint;
  readonly mode: 'on_demand' | 'scheduled';
}

/**
 * Whether a new part may join its order: at most `maxPickups` open parts, the same drop-off
 * (within the gap) and the same mode, so that one courier can carry them together.
 */
export function checkOrderPart(
  settings: ConsolidationSettings,
  open: readonly OrderPart[],
  part: Omit<OrderPart, 'deliveryId'>,
): void {
  if (open.length + 1 > settings.maxPickups) {
    throw new DeliveryDomainError(
      'consolidation.too-many-pickups',
      `One order takes at most ${settings.maxPickups} pickups`,
    );
  }
  const first = open[0];
  if (first === undefined) return;
  if (straightLineMetres(first.dropoff, part.dropoff) > settings.maxDropoffGapMetres) {
    throw new DeliveryDomainError(
      'consolidation.dropoff-mismatch',
      'Every part of one order goes to the same drop-off',
    );
  }
  if (first.mode !== part.mode) {
    throw new DeliveryDomainError(
      'consolidation.mode-mismatch',
      'Every part of one order is on demand, or every part scheduled',
    );
  }
}

/** Where a part stands in its order: `position` of `pickups` (1-based, booking order). */
export interface OrderPosition {
  readonly position: number;
  readonly pickups: number;
}

export function positionIn(
  parts: readonly { readonly deliveryId: Id<'Delivery'> }[],
  deliveryId: Id<'Delivery'>,
): OrderPosition | undefined {
  const index = parts.findIndex((part) => part.deliveryId === deliveryId);
  return index < 0 ? undefined : { position: index + 1, pickups: parts.length };
}

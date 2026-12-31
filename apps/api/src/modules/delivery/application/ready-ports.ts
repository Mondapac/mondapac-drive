import type { Id, MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { DeliveryMode } from '../domain/schedule';
import type { ReadyFacts } from '../domain/sellers-sla';

/** A delivery's readiness as the ready signal needs it (package 101). */
export interface ReadyRecord extends ReadyFacts {
  readonly merchantId: string;
  readonly status: DeliveryStatus;
  readonly mode: DeliveryMode;
}

/**
 * The order-ready facts kept beside each delivery (package 101), inside the caller's unit of
 * work. Not part of the delivery's version: a ready signal never races a courier's step.
 */
export interface ReadySignalRepository {
  /** The delivery's readiness, or undefined when the Market has no such delivery. */
  find(market: MarketContext, id: Id<'Delivery'>): Promise<ReadyRecord | undefined>;
  /**
   * Records the seller's ready signal while the delivery is in one of `whileStatuses` and was
   * not marked ready yet. False, and nothing written, otherwise.
   */
  markReady(
    market: MarketContext,
    id: Id<'Delivery'>,
    at: Temporal.Instant,
    whileStatuses: readonly DeliveryStatus[],
  ): Promise<boolean>;
  /** Records the first pickup reading over the cold-chain limit; false when one is recorded. */
  recordPickupColdBreach(
    market: MarketContext,
    id: Id<'Delivery'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
}
export const READY_SIGNALS = Symbol('ReadySignalRepository');

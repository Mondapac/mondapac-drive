import type { MarketId } from '@mondapac-drive/shared-kernel';

/**
 * Everything about dispatch that differs by Market: the `dispatch` section of
 * `config/markets/<CODE>.json`, read through the platform's MarketRegistry.
 */
export interface DispatchSettings {
  readonly marketId: MarketId;
  /** How long a courier has to accept an offer. */
  readonly offerTimeoutSeconds: number;
  /** How many couriers receive an offer at the same time; 1 offers one courier at a time. */
  readonly waveSize: number;
  /** Waves sent before the job is exhausted and handed to a dispatcher. */
  readonly maxRounds: number;
  /** A scheduled delivery opens for dispatch this long before its window starts. */
  readonly scheduledLeadMinutes: number;
  /** Couriers farther than this from the pickup are not offered the delivery. */
  readonly searchRadiusMetres: number;
  /** The most nearby couriers considered for one wave. */
  readonly candidateLimit: number;
  /** Decimal places of the drop-off point an offer shows before accept (a grid, not a house). */
  readonly offerPointDecimals: number;
  /** When an on-demand delivery is due, counted from its booking (the dispatch board). */
  readonly onDemandTargetMinutes: number;
  /**
   * `automatic` offers deliveries in waves; `manual` sends no offers: every delivery waits,
   * unassigned, for a dispatcher (owner decision 2026-12-13).
   */
  readonly mode: 'automatic' | 'manual';
  /** Offer employed couriers on shift before gig couriers (nearest first in each group). */
  readonly preferEmployed: boolean;
}

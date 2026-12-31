import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { EtaWatchSettings } from './eta-watch';
import type { DispatchMode, SmartSettings } from './smart-dispatch';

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
   * The Market's default mode: `automatic` offers deliveries in waves; `assisted` shows the
   * smart dispatcher's choice for a dispatcher to confirm (handoff 80); `manual` sends no offers:
   * every delivery waits, unassigned, for a dispatcher (owner decision 2026-12-13). Areas and
   * time windows may override it (`smart.areaModes`, `smart.windows`).
   */
  readonly mode: DispatchMode;
  /** Offer employed couriers on shift before gig couriers; with smart scoring, an employee's lead. */
  readonly preferEmployed: boolean;
  /** Smart dispatch (handoff 80). */
  readonly smart: SmartSettings;
  /** The delay watch and rescue (handoff 96). */
  readonly etaWatch: EtaWatchSettings;
  /** The Market's IANA time zone: time windows and "today" are local. */
  readonly timeZone: string;
  /** Average speed for a trip estimate (the planner's), km/h. */
  readonly averageSpeedKmh: number;
  /** Minutes a stop takes (the planner's): a soon-free courier's drop-off (handoff 82). */
  readonly serviceMinutesPerStop: number;
}

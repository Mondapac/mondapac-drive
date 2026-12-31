import type {
  CallContext,
  GeoPoint,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { WatchRecord, WatchState } from '../../domain/eta-watch';

// The ports of the delay watch and rescue (handoff 96).

/** The delay watch's records, one per delivery. Inside the caller's unit of work. */
export interface EtaWatchRepository {
  /** The records of these deliveries (closed ones too), by delivery id. */
  find(
    market: MarketContext,
    deliveryIds: readonly Id<'Delivery'>[],
  ): Promise<ReadonlyMap<string, WatchRecord>>;
  /** Inserts or replaces each record (one row per delivery). */
  save(market: MarketContext, records: readonly WatchRecord[]): Promise<void>;
  /** Open records at risk or late, at most `limit` (any order: the caller sorts). */
  alerts(market: MarketContext, limit: number): Promise<WatchRecord[]>;
  /**
   * Closes the open records last checked before `before` (deliveries the last full check no
   * longer saw: cancelled, ended or no longer dispatch's). Answers how many.
   */
  closeUnseen(market: MarketContext, before: Temporal.Instant): Promise<number>;
  /** When the Market's watch last checked, undefined before the first check. */
  lastCheck(market: MarketContext): Promise<Temporal.Instant | undefined>;
  /**
   * The dispatch jobs the watch looks at: waiting for a courier (offering, exhausted), assigned,
   * and collected since `collectedSince` whose record is not closed; chilled and frozen first,
   * then oldest first, at most `limit`.
   */
  watchableJobs(
    market: MarketContext,
    collectedSince: Temporal.Instant,
    limit: number,
  ): Promise<Id<'DispatchJob'>[]>;
}
export const ETA_WATCH_REPOSITORY = Symbol('EtaWatchRepository');

/** A courier's last fresh live position (tracking), never leaving dispatch. */
export interface CourierLocator {
  positionOf(context: CallContext, courierId: Id<'Courier'>): Promise<GeoPoint | undefined>;
}
export const COURIER_LOCATOR = Symbol('CourierLocator');

/** The delay watch's monitoring (package 58 registry). Counts only. */
export interface EtaWatchMetrics {
  /** The open deliveries per state after a check. */
  checked(marketId: MarketId, counts: Readonly<Record<WatchState, number>>): void;
  /** A rescue was made (or, in shadow, chosen). */
  rescued(marketId: MarketId, method: 'manual' | 'automatic' | 'shadow'): void;
}
export const ETA_WATCH_METRICS = Symbol('EtaWatchMetrics');

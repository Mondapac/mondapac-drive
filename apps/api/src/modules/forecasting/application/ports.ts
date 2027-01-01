import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { ForecastMethod, ForecastSettings } from '../domain/forecast';
import type { OpenShiftState } from '../domain/open-shift';

/** One booking as forecasting counts it: where and when the work is, never who for. */
export interface DemandFact {
  readonly deliveryId: string;
  readonly serviceAreaCode: string;
  readonly mode: 'on_demand' | 'scheduled';
  /** When the work is: the booking (on demand) or the window's start (scheduled). */
  readonly demandAt: Temporal.Instant;
  /** The Market's local day and quarter hour of `demandAt` when it was recorded. */
  readonly date: string;
  readonly quarter: number;
  readonly cancelled: boolean;
}

/** A count of bookings of one area in one quarter of one local day. */
export interface DemandCountRow {
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly quarter: number;
  readonly count: number;
}

/** Forecasting's demand read model of one Market. Runs inside the caller's unit of work. */
export interface DemandStore {
  find(market: MarketContext, deliveryId: string): Promise<DemandFact | undefined>;
  /** Inserts a booking once; a second insert of the same delivery changes nothing. */
  insert(market: MarketContext, fact: DemandFact): Promise<void>;
  markCancelled(market: MarketContext, deliveryId: string): Promise<void>;
  /** Bookings not cancelled on the local days `from` to `to` (both included), by area and quarter. */
  counts(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<DemandCountRow[]>;
  /** Each area's first local day with a booking not cancelled. */
  firstDates(market: MarketContext): Promise<ReadonlyMap<string, string>>;
}
export const DEMAND_STORE = Symbol('DemandStore');

/** A slot's forecast as it was made the day before (for accuracy). */
export interface ForecastSnapshot {
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly startQuarter: number;
  readonly quarters: number;
  /** Expected bookings, one decimal. */
  readonly expected: number;
  readonly method: ForecastMethod;
  readonly madeAt: Temporal.Instant;
}

export interface SnapshotStore {
  /** Keeps the slots not kept yet (area, day and slot); answers how many were new. */
  insertMissing(market: MarketContext, rows: readonly ForecastSnapshot[]): Promise<number>;
  /** The kept slots of the local days `from` to `to` (both included). */
  between(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<ForecastSnapshot[]>;
}
export const SNAPSHOT_STORE = Symbol('SnapshotStore');

export interface OpenShiftRepository {
  find(market: MarketContext, id: Id<'OpenShift'>): Promise<OpenShiftState | undefined>;
  /**
   * Writes a shift: a new one (`previousVersion` undefined) or over the stored version, with its
   * takers. Throws `StaleAggregateError` when it changed meanwhile.
   */
  save(
    market: MarketContext,
    shift: OpenShiftState,
    previousVersion: number | undefined,
  ): Promise<void>;
  /** The shifts on the local days `from` to `to`, optionally of one area, by date and start. */
  between(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<OpenShiftState[]>;
  /** How many open shifts (not cancelled) the courier has taken on a local day. */
  claimsOn(market: MarketContext, accountId: string, date: string): Promise<number>;
}
export const OPEN_SHIFT_REPOSITORY = Symbol('OpenShiftRepository');

/** What forecasting needs of the Market's configuration. */
export interface ForecastingConfiguration {
  readonly timeZone: string;
  readonly settings: ForecastSettings;
  /** The Market's service area codes. */
  readonly serviceAreaCodes: readonly string[];
  /**
   * Each tier's head start in minutes for new open shifts (incentives' tiers, handoff 98); empty
   * unless incentives is on with tiers switched on.
   */
  readonly earlyBookingMinutes: readonly number[];
}

export interface ForecastingSettingsProvider {
  get(marketId: MarketId): ForecastingConfiguration;
}
export const FORECASTING_SETTINGS = Symbol('ForecastingSettingsProvider');

/** A booking's facts forecasting reads from delivery (its system read). */
export interface BookedDelivery {
  readonly serviceAreaCode: string;
  readonly mode: 'on_demand' | 'scheduled';
  readonly bookedAt: Temporal.Instant;
  readonly cancelled: boolean;
}

export interface DeliveryDemandReads {
  read(context: CallContext, deliveryId: string): Promise<BookedDelivery | undefined>;
}
export const DELIVERY_DEMAND_READS = Symbol('DeliveryDemandReads');

/** A planned shift of an employed courier: area and times only. */
export interface PlannedSpan {
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly startMinute: number;
  readonly minutes: number;
}

/** What forecasting reads of fleet (its in-process facade). */
export interface FleetCoverage {
  plannedSpans(
    context: CallContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<readonly PlannedSpan[]>;
  mayTakeOpenShift(context: CallContext, accountId: string): Promise<boolean>;
  /** The active contractors of an area, to tell of a new open shift (at most `limit`). */
  openShiftCandidates(
    context: CallContext,
    serviceAreaCode: string,
    limit: number,
  ): Promise<readonly string[]>;
}

/**
 * Couriers' tiers as incentives published them (handoff 98), for earlier open-shift booking. A
 * courier incentives never told of is at the first tier (rank 0).
 */
export interface CourierTierStore {
  rankOf(market: MarketContext, accountId: string): Promise<number>;
  /** Keeps the rank of a tier change (a later change wins; a replay changes nothing). */
  set(
    market: MarketContext,
    accountId: string,
    rank: number,
    changedAt: Temporal.Instant,
  ): Promise<void>;
}
export const COURIER_TIER_STORE = Symbol('CourierTierStore');
export const FLEET_COVERAGE = Symbol('FleetCoverage');

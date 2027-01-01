import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { CampaignState, StoredStatus } from '../domain/campaign';
import type { DeliveryFact, OnlineSpan } from '../domain/evaluation';
import type { LngLat } from '../domain/geometry';
import type { IncentiveSettings } from '../domain/settings';

export interface CampaignQuery {
  readonly statuses?: readonly StoredStatus[];
  /** Approved campaigns only: ending at or after (ended ones), or before (not ended). */
  readonly endsAfter?: Temporal.Instant;
  readonly endsBefore?: Temporal.Instant;
  /** The id of the last campaign of the previous page (newest first). */
  readonly after?: Id<'Campaign'>;
  readonly limit: number;
}

export interface CampaignRepository {
  find(market: MarketContext, id: Id<'Campaign'>): Promise<CampaignState | undefined>;
  /** Writes a campaign, new (`previousVersion` undefined) or over the stored version; throws `StaleAggregateError`. */
  save(
    market: MarketContext,
    campaign: CampaignState,
    previousVersion: number | undefined,
  ): Promise<void>;
  /** Newest first. */
  list(market: MarketContext, query: CampaignQuery): Promise<CampaignState[]>;
  /** Pending ones, and approved ones not ended at `now`. */
  countOpen(market: MarketContext, now: Temporal.Instant): Promise<number>;
  /** Approved campaigns whose evaluation may still owe awards: started, and ended after `since`. */
  toEvaluate(
    market: MarketContext,
    now: Temporal.Instant,
    since: Temporal.Instant,
  ): Promise<CampaignState[]>;
  /** Campaigns by id (for reports). */
  byIds(market: MarketContext, ids: readonly string[]): Promise<CampaignState[]>;
}
export const CAMPAIGN_REPOSITORY = Symbol('CampaignRepository');

export type AwardMode = 'shadow' | 'granted';

export interface AwardRow {
  readonly id: Id<'Award'>;
  readonly campaignId: string;
  readonly courierId: string;
  readonly reason: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly mode: AwardMode;
  readonly date: string;
  readonly recordedAt: Temporal.Instant;
}

export interface CampaignSpend {
  readonly spentMinor: bigint;
  readonly awards: number;
  readonly couriers: number;
}

export interface AwardTotals {
  readonly campaignId: string;
  readonly mode: AwardMode;
  readonly amountMinor: bigint;
  readonly awards: number;
  readonly couriers: number;
}

export interface AwardStore {
  /** `courierId|reason` of every award of the campaign. */
  keysOf(market: MarketContext, campaignId: string): Promise<Set<string>>;
  spendOf(
    market: MarketContext,
    campaignIds: readonly string[],
  ): Promise<Map<string, CampaignSpend>>;
  /** Inserts awards once each; answers the ids of those new. */
  insert(market: MarketContext, awards: readonly AwardRow[]): Promise<Set<string>>;
  /** What one courier was awarded per local day `from` to `to` (both included), in a mode. */
  courierDays(
    market: MarketContext,
    courierIds: readonly string[],
    from: string,
    to: string,
    mode: AwardMode,
  ): Promise<Map<string, bigint>>;
  /** What was awarded in a mode on local days `from` to `to`. */
  total(market: MarketContext, from: string, to: string, mode: AwardMode): Promise<bigint>;
  /** Newest first. */
  listOf(
    market: MarketContext,
    campaignId: string,
    after: string | undefined,
    limit: number,
  ): Promise<AwardRow[]>;
  totalsByCampaign(market: MarketContext, from: string, to: string): Promise<AwardTotals[]>;
  totalsByDay(
    market: MarketContext,
    from: string,
    to: string,
  ): Promise<{ date: string; mode: AwardMode; amountMinor: bigint }[]>;
  /** A courier's awards of campaigns, in a mode. */
  ofCourier(
    market: MarketContext,
    courierId: string,
    campaignIds: readonly string[],
    mode: AwardMode,
  ): Promise<AwardRow[]>;
}
export const AWARD_STORE = Symbol('AwardStore');

export interface FactStore {
  insertDelivery(market: MarketContext, fact: DeliveryFact): Promise<void>;
  /** Deliveries whose pay payouts has not recorded yet, oldest first. */
  pendingPay(market: MarketContext, limit: number): Promise<DeliveryFact[]>;
  setPay(
    market: MarketContext,
    deliveryId: string,
    status: 'paid' | 'unpaid',
    earningMinor: bigint | null,
  ): Promise<void>;
  /** Deliveries in `[from, to)`, optionally of some areas or one courier. */
  deliveries(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    filter?: { readonly areas?: readonly string[]; readonly courierId?: string },
  ): Promise<DeliveryFact[]>;
  /** Completed deliveries per courier since `since`. */
  countsByCourier(market: MarketContext, since: Temporal.Instant): Promise<Map<string, number>>;
  insertBooking(
    market: MarketContext,
    booking: { deliveryId: string; serviceAreaCode: string; bookedAt: Temporal.Instant },
  ): Promise<void>;
  /** Bookings per area since `since`. */
  bookingsByArea(market: MarketContext, since: Temporal.Instant): Promise<Map<string, number>>;
  /** Opens a span unless one is open; closes an open span. */
  wentOnline(
    market: MarketContext,
    id: string,
    courierId: string,
    at: Temporal.Instant,
  ): Promise<void>;
  wentOffline(market: MarketContext, courierId: string, at: Temporal.Instant): Promise<void>;
  /** Spans overlapping `[from, to)`. */
  online(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    courierIds?: readonly string[],
  ): Promise<OnlineSpan[]>;
  /** Drops bookings, deliveries and closed spans older than their cut-offs; answers rows dropped. */
  purge(
    market: MarketContext,
    cutoffs: {
      readonly bookings: Temporal.Instant;
      readonly deliveries: Temporal.Instant;
      readonly online: Temporal.Instant;
    },
  ): Promise<number>;
}
export const FACT_STORE = Symbol('FactStore');

export interface CourierTierRow {
  readonly id: Id<'CourierTier'>;
  readonly courierId: string;
  readonly rank: number;
  readonly deliveries: number;
  /** The rank forecasting was last told (null: never told, it assumes the first level). */
  readonly publishedRank: number | null;
  readonly version: number;
}

export interface TierStore {
  all(market: MarketContext): Promise<Map<string, CourierTierRow>>;
  find(market: MarketContext, courierId: string): Promise<CourierTierRow | undefined>;
  /** Inserts or updates over the stored version; throws `StaleAggregateError`. */
  save(
    market: MarketContext,
    row: CourierTierRow,
    previousVersion: number | undefined,
    at: Temporal.Instant,
  ): Promise<void>;
  countsByRank(market: MarketContext): Promise<Map<number, number>>;
}
export const TIER_STORE = Symbol('TierStore');

/** A service area as incentives reads it. */
export interface AreaView {
  readonly code: string;
  readonly boundary: readonly LngLat[] | null;
}

/** What incentives needs of the Market's configuration. */
export interface IncentivesConfiguration {
  readonly timeZone: string;
  /** The settlement currency: awards are paid in it. */
  readonly currency: string;
  readonly settings: IncentiveSettings;
  readonly areas: readonly AreaView[];
}

export interface IncentivesSettingsProvider {
  get(marketId: MarketId): IncentivesConfiguration;
}
export const INCENTIVES_SETTINGS = Symbol('IncentivesSettingsProvider');

/** A delivery's pay as payouts recorded it. */
export type PayRead =
  | { readonly status: 'pending' }
  | { readonly status: 'unpaid' }
  | { readonly status: 'paid'; readonly earningMinor: bigint };

/** What incentives reads of other modules, each a system read in this process. */
export interface OutsideReads {
  /** The delivery's service area, or undefined when the Market has no such delivery. */
  areaOf(context: CallContext, deliveryId: string): Promise<string | undefined>;
  payOf(context: CallContext, deliveryId: string): Promise<PayRead>;
  referralStarts(
    context: CallContext,
    courierIds: readonly string[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>>;
  /** Whether the courier is an active contractor (gig courier). */
  isContractor(context: CallContext, accountId: string): Promise<boolean>;
  /** The forecast's slots while it is on; empty otherwise. */
  demandOutlook(context: CallContext): Promise<{
    readonly on: boolean;
    readonly slots: readonly {
      readonly serviceAreaCode: string;
      readonly date: string;
      readonly startMinute: number;
      readonly minutes: number;
      readonly expected: number;
      readonly gap: number;
    }[];
  }>;
}
export const OUTSIDE_READS = Symbol('OutsideReads');

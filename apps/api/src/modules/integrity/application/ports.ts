import type { CallContext, MarketContext, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { Decision, IntegrityCase, Signal } from '../domain/case';
import type { IntegritySettings, LatLng, SignalKind, TrailPoint } from '../domain/signals';

/**
 * A raw fact the counting detectors look back over: an app install a courier used (`device`),
 * an offer a courier declined (`declined`), a declined job the courier later took with a pay
 * boost (`boosted-after-decline`), or a failed delivery at an address (`failed-at-address`).
 * `key` is a keyed hash (device, address) or null.
 */
export const OBSERVATION_KINDS = [
  'device',
  'declined',
  'boosted-after-decline',
  'failed-at-address',
] as const;
export type ObservationKind = (typeof OBSERVATION_KINDS)[number];

export interface Observation {
  readonly kind: ObservationKind;
  readonly courierId: string;
  readonly key: string | null;
  readonly deliveryId: string | null;
  readonly at: Temporal.Instant;
}

export interface CaseListQuery {
  readonly status: 'open' | 'decided';
  readonly limit: number;
}

export interface PurgeCounts {
  readonly signals: number;
  readonly observations: number;
  readonly cases: number;
}

/** Integrity's store of one Market. Every method runs inside the caller's unit of work. */
export interface IntegrityRepository {
  addObservation(market: MarketContext, observation: Observation): Promise<void>;
  /** Observations of a kind since an instant, filtered by courier, key and delivery when given. */
  countObservations(
    market: MarketContext,
    kind: ObservationKind,
    since: Temporal.Instant,
    filter: {
      readonly courierId?: string;
      readonly key?: string;
      readonly deliveryId?: string;
    },
  ): Promise<number>;
  /** Distinct couriers among a key's observations of a kind since an instant. */
  distinctCouriers(
    market: MarketContext,
    kind: ObservationKind,
    key: string,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Distinct keys among a courier's observations of a kind since an instant. */
  distinctKeys(
    market: MarketContext,
    kind: ObservationKind,
    courierId: string,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Whether a signal of this kind about this courier and subject was raised since an instant. */
  signalSince(
    market: MarketContext,
    courierId: string,
    kind: SignalKind,
    subject: string,
    since: Temporal.Instant,
  ): Promise<boolean>;
  insertSignal(market: MarketContext, signal: Signal): Promise<void>;
  findOpenCase(market: MarketContext, courierId: string): Promise<IntegrityCase | undefined>;
  findCase(market: MarketContext, caseId: string): Promise<IntegrityCase | undefined>;
  /** Inserts a new case (expectedVersion undefined) or replaces the stored one at that version. */
  saveCase(
    market: MarketContext,
    found: IntegrityCase,
    expectedVersion: number | undefined,
  ): Promise<void>;
  /** Open cases by score (highest first), decided ones newest first. */
  listCases(market: MarketContext, query: CaseListQuery): Promise<IntegrityCase[]>;
  signalsOfCase(market: MarketContext, caseId: string, limit: number): Promise<Signal[]>;
  /** Shadow signals since an instant, newest first. */
  shadowSignals(market: MarketContext, since: Temporal.Instant, limit: number): Promise<Signal[]>;
  /** Counts of live and shadow signals by kind since an instant (the shadow tab's tuning view). */
  signalCounts(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<
    { readonly kind: SignalKind; readonly mode: 'shadow' | 'on'; readonly count: number }[]
  >;
  /** Whether a decided case asks the courier for photo proof at `now`. */
  photoProofRequired(
    market: MarketContext,
    courierId: string,
    now: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * Deletes at most `batch` rows of each kind older than `before`: signals and observations,
   * and decided cases (with their signals) decided before it. Open cases stay.
   */
  purge(market: MarketContext, before: Temporal.Instant, batch: number): Promise<PurgeCounts>;
}
export const INTEGRITY_REPOSITORY = Symbol('IntegrityRepository');

/** Keyed hashes, so a device's install id or an address is never stored as given. */
export interface IntegrityKeys {
  device(market: MarketId, installId: string): string;
  /** An address as its postcode and its point rounded to about 10 m. */
  address(market: MarketId, postcode: string, point: LatLng): string;
}
export const INTEGRITY_KEYS = Symbol('IntegrityKeys');

/** A delivery's drop-off as delivery's system read gives it, or undefined when unknown. */
export interface DeliveryDropoffs {
  dropoff(
    context: CallContext,
    deliveryId: string,
  ): Promise<{ readonly point: LatLng; readonly postcode: string } | undefined>;
}
export const DELIVERY_DROPOFFS = Symbol('DeliveryDropoffs');

/** A delivery's breadcrumb trail from tracking's system read (empty when none is kept). */
export interface DeliveryTrails {
  trail(context: CallContext, deliveryId: string): Promise<TrailPoint[]>;
}
export const DELIVERY_TRAILS = Symbol('DeliveryTrails');

export interface IntegritySettingsProvider {
  get(marketId: MarketId): IntegritySettings;
}
export const INTEGRITY_SETTINGS = Symbol('IntegritySettingsProvider');

export type { Decision };

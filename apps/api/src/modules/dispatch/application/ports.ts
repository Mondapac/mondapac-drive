import type {
  CallContext,
  GeoPoint,
  Id,
  MarketContext,
  MarketId,
  Money,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { Temperature, VehicleType } from '../domain/courier';
import type { DispatchJob, JobStatus, PayBoost } from '../domain/dispatch-job';
import type { DispatchSettings } from '../domain/dispatch-settings';
import type { AvailableCourier, DispatchRequirements, NearbyCourier } from '../domain/matching';
import type { DispatchPause, Suggestion } from '../domain/smart-dispatch';

/**
 * The dispatch jobs of one Market. Every method runs inside the caller's unit of work
 * (`platform/unit-of-work`): reads in a read-only or read-write unit, writes in a read-write one.
 */
export interface DispatchJobRepository {
  findById(market: MarketContext, id: Id<'DispatchJob'>): Promise<DispatchJob | undefined>;
  findByDelivery(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DispatchJob | undefined>;
  /**
   * The open jobs whose next action is due at `now`, oldest first; with `coldFirst`, chilled and
   * frozen jobs before ambient ones (handoff 80).
   */
  findDue(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
    options?: { readonly coldFirst?: boolean },
  ): Promise<Id<'DispatchJob'>[]>;
  /**
   * Jobs held for a dispatcher (OFFERING with no next action, not "manual only"), oldest first:
   * the sweep resumes them once their area is automatic again, or suggests a courier for them in
   * an assisted area. Without `areas`, every parked job.
   */
  findParked(
    market: MarketContext,
    limit: number,
    areas?: { readonly resume: readonly string[]; readonly suggest: readonly string[] },
  ): Promise<Id<'DispatchJob'>[]>;
  /** The service areas of the parked jobs (not "manual only"). */
  parkedAreas(market: MarketContext): Promise<string[]>;
  /**
   * Of these couriers, those who hold a pending, unexpired offer or an assigned job: the busy
   * guard (fleet's busy flag lags behind dispatch through the outbox).
   */
  busyCouriers(
    market: MarketContext,
    courierIds: readonly Id<'Courier'>[],
    now: Temporal.Instant,
  ): Promise<ReadonlySet<string>>;
  /**
   * Locks these couriers for dispatch until the unit ends (package 81, Hassan L1): a unit that
   * offers or assigns a courier takes the lock before its busy guard reads, so two units that
   * would give one courier two offers or assignments at once run one after the other, and the
   * second sees the first's. Read-write unit only; ids that are not ids are skipped.
   */
  lockCouriers(market: MarketContext, courierIds: readonly string[]): Promise<void>;
  /**
   * What these couriers are committed to in dispatch (handoff 82): those holding a pending,
   * unexpired offer; each courier's ASSIGNED (not yet collected) jobs' deliveries, oldest
   * assignment first; and those on a released or started route (never stacked). Collected
   * parcels are not here: fleet's open deliveries count those.
   */
  commitments(
    market: MarketContext,
    courierIds: readonly Id<'Courier'>[],
    now: Temporal.Instant,
  ): Promise<CourierCommitments>;
  /** The job holding the offer of this id, or undefined. */
  findByOffer(
    market: MarketContext,
    offerId: Id<'DispatchOffer'>,
  ): Promise<DispatchJob | undefined>;
  /** The jobs where this courier holds a pending offer (the offer may have expired since). */
  findWithPendingOfferFor(market: MarketContext, courierId: Id<'Courier'>): Promise<DispatchJob[]>;
  /** Inserts a new job (version 1). Answers false, and writes nothing, when the delivery has one. */
  insert(market: MarketContext, job: DispatchJob): Promise<boolean>;
  /**
   * Saves `job` (version n + 1) over version n, with its new and changed offers. Throws
   * `StaleAggregateError` when the stored version is no longer n.
   */
  update(market: MarketContext, job: DispatchJob): Promise<void>;
}
export const DISPATCH_JOB_REPOSITORY = Symbol('DispatchJobRepository');

/**
 * Couriers on shift and free to take a delivery, with their vehicle (fleet's
 * `FleetDirectory.findEligibleCouriers`). Read before the unit of work opens.
 */
export interface CourierAvailability {
  /** With `includeBusy`, couriers who carry a delivery too, marked `busy` (handoff 82). */
  findEligibleCouriers(
    context: CallContext,
    needs: DispatchRequirements,
    options?: { readonly includeBusy?: boolean },
  ): Promise<readonly AvailableCourier[]>;
}
export const COURIER_AVAILABILITY = Symbol('CourierAvailability');

/** What a set of couriers is committed to in dispatch (handoff 82). */
export interface CourierCommitments {
  readonly offered: ReadonlySet<string>;
  readonly assigned: ReadonlyMap<string, readonly Id<'Delivery'>[]>;
  readonly onRoute: ReadonlySet<string>;
}

/** Couriers' last known distance from a point (tracking's `CourierPositions`). */
export interface CourierProximity {
  nearestCouriers(
    context: CallContext,
    point: GeoPoint,
    options: {
      readonly radiusMetres: number;
      readonly limit: number;
      /**
       * Only couriers whose latest position names this service area. Dispatch leaves it unset:
       * the courier app's pings carry no service area, and fleet's availability already keeps
       * the couriers of the job's service area only (package 59 end-to-end run).
       */
      readonly serviceArea?: string;
    },
  ): Promise<readonly NearbyCourier[]>;
}
export const COURIER_PROXIMITY = Symbol('CourierProximity');

/**
 * A stop of a delivery as dispatch reads it: no street address, contact name or phone (the
 * courier reads those on delivery's job after accepting).
 */
export interface DeliveryStop {
  /** From delivery's geocode; absent or null when delivery has none (handoff 34). */
  readonly suburb?: string | null;
  readonly postcode: string;
  readonly point: GeoPoint;
}

/** What dispatch needs to know about a delivery to offer it (delivery's `DeliveryDispatchView`). */
export interface DeliveryForDispatch {
  readonly status: string;
  readonly serviceAreaCode: string;
  readonly pickup: DeliveryStop;
  readonly dropoff: DeliveryStop;
  /** The quoted trip distance. */
  readonly distanceMetres: number;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
  /** The vehicle the delivery was quoted for. */
  readonly vehicle: VehicleType;
  readonly window?: { readonly start: Temporal.Instant; readonly end: Temporal.Instant };
  /** Package 101: ready gating holds the offers until this instant; absent means at once. */
  readonly offerNotBefore?: Temporal.Instant;
}

/**
 * Delivery's read for dispatch, for the system actor only (event subscribers): `undefined` for a
 * delivery the Market does not have.
 */
export interface DeliveryFacts {
  forDispatch(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForDispatch | undefined>;
}
export const DELIVERY_FACTS = Symbol('DeliveryFacts');

/** Courier accounts as identity knows them. */
export interface CourierAccounts {
  /**
   * Whether the id names an active courier account of the Market, asked as the calling actor
   * (an admin holding the courier view, or the system actor); `undefined` when the actor may not
   * ask.
   */
  isActive(context: CallContext, accountId: string): Promise<boolean | undefined>;
}
export const COURIER_ACCOUNTS = Symbol('CourierAccounts');

/**
 * A courier's employment type now (fleet), read when a dispatcher confirms a suggestion (package
 * 81, Hassan L3): `undefined` when fleet has no such courier or could not answer.
 */
export interface CourierEmployment {
  employmentOf(
    context: CallContext,
    courierId: Id<'Courier'>,
  ): Promise<'employee' | 'contractor' | undefined>;
}
export const COURIER_EMPLOYMENT = Symbol('CourierEmployment');

/** The dispatch settings of the Markets this deployment hosts. */
export interface DispatchSettingsProvider {
  get(marketId: MarketId): DispatchSettings;
}
export const DISPATCH_SETTINGS = Symbol('DispatchSettingsProvider');

/** The delivery an offer prices: the facts delivery quoted it with. */
export interface OfferToPrice {
  readonly deliveryId: Id<'Delivery'>;
  readonly vehicle: VehicleType;
  readonly distanceMetres: number;
  readonly temperature: Temperature;
  /** The pay boost the offer carries, added to the quoted earning. */
  readonly payBoost?: PayBoost;
}

/**
 * What an offer pays, part by part (payouts' `OfferPay`, handoff 97): the parts before tax, the
 * tax added and the total the courier earns.
 */
export interface OfferPay {
  readonly base: Money;
  readonly distance: Money;
  readonly coldChain: Money;
  readonly boost: Money;
  readonly tax: Money;
  readonly total: Money;
}

/**
 * What the signed-in courier will earn for an offered delivery (payouts' `EarningsQuote`), asked
 * as the courier; null when there is nothing to show (an employee, no payee profile, no rate).
 */
export interface OfferEarnings {
  forOffer(context: CallContext, offer: OfferToPrice): Promise<OfferPay | null>;
}
export const OFFER_EARNINGS = Symbol('OfferEarnings');

/** One assignment for monitoring: when dispatching could start and when a courier took it. */
export interface AssignmentTiming {
  /** The later of the job's creation and its opening time (a scheduled delivery opens later). */
  readonly readyAt: Temporal.Instant;
  readonly assignedAt: Temporal.Instant;
}

/**
 * Counts for operations monitoring (handoff 58): statuses, times and counts only, never a
 * courier id or an address. Runs inside the caller's read-only unit.
 */
export interface DispatchHealthReads {
  /** Offers sent at or after `since`, per offer status. */
  offersSentSince(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<Readonly<Record<string, number>>>;
  /** Jobs assigned at or after `since`, at most `limit`, newest first. */
  assignedSince(
    market: MarketContext,
    since: Temporal.Instant,
    limit: number,
  ): Promise<readonly AssignmentTiming[]>;
  /** Jobs per status, for the statuses given. */
  jobsByStatus(
    market: MarketContext,
    statuses: readonly string[],
  ): Promise<Readonly<Record<string, number>>>;
}
export const DISPATCH_HEALTH_READS = Symbol('DispatchHealthReads');

/** An offer still waiting for its courier's answer, as the dispatch board shows it. */
export interface BoardOffer {
  readonly courierId: Id<'Courier'>;
  readonly expiresAt: Temporal.Instant;
}

/**
 * One open job for the dispatch board (handoff 63): its status, round, the offers still out and
 * the assignment. No stop, address or contact: the panel reads those from delivery.
 */
export interface BoardJob {
  readonly deliveryId: Id<'Delivery'>;
  readonly status: JobStatus;
  readonly round: number;
  readonly opensAt: Temporal.Instant;
  readonly temperature: Temperature;
  /** The job's pickup point (the seller's, never a recipient's). */
  readonly pickup: GeoPoint;
  readonly pendingOffers: readonly BoardOffer[];
  readonly assignment: {
    readonly courierId: Id<'Courier'>;
    readonly vehicle: VehicleType;
    readonly method: 'offer' | 'manual' | 'direct';
    readonly at: Temporal.Instant;
  } | null;
  /** The service area: the board shows the job's mode, which may differ per area. */
  readonly serviceAreaCode: string;
  /** A dispatcher marked the delivery "manual only" (handoff 80). */
  readonly manualOnly: boolean;
  /** No offer out and no next action: held for a dispatcher (manual, assisted, paused). */
  readonly parked: boolean;
  /** The smart dispatcher's choice (assisted suggestion or shadow), with its reasons. */
  readonly suggestion: Suggestion | null;
}

/** The dispatch board's read of open jobs. Runs inside the caller's read-only unit. */
export interface DispatchBoardReads {
  /** Jobs in these statuses, oldest first, at most `limit`, each with its pending offers. */
  openJobs(
    market: MarketContext,
    statuses: readonly JobStatus[],
    limit: number,
  ): Promise<readonly BoardJob[]>;
}
export const DISPATCH_BOARD_READS = Symbol('DispatchBoardReads');

/** What fleet knows of a courier for ranking (handoff 80): history over the last 30 days. */
export interface CourierRankingFacts {
  readonly acceptanceRate: number | null;
  readonly onTimeRate: number | null;
  /** Deliveries finished since the start of the Market's local day. */
  readonly deliveredToday: number;
}

/** Fleet's ranking facts of couriers, by account id. Read before the unit of work opens. */
export interface CourierRanking {
  factsOf(
    context: CallContext,
    courierIds: readonly Id<'Courier'>[],
    since: {
      readonly history: Temporal.Instant;
      readonly today: Temporal.Instant;
      readonly now: Temporal.Instant;
    },
  ): Promise<ReadonlyMap<string, CourierRankingFacts>>;
}
export const COURIER_RANKING = Symbol('CourierRanking');

/** Travel times to the pickup (platform routing's travel-time matrix). */
export interface PickupTravelTimes {
  /**
   * Seconds from each origin to `destination` by `source`, in the order of `origins`; null where
   * the source has no answer. Undefined when the source is down, unconfigured or over its cap:
   * the caller falls back to the straight-line estimate.
   */
  secondsTo(
    market: MarketContext,
    origins: readonly GeoPoint[],
    destination: GeoPoint,
    vehicle: VehicleType,
    source: 'osrm' | 'google',
  ): Promise<readonly (number | null)[] | undefined>;
  /** The straight-line estimate, in seconds (always answers). */
  straightSeconds(
    market: MarketContext,
    from: GeoPoint,
    to: GeoPoint,
    vehicle: VehicleType,
  ): number;
}
export const PICKUP_TRAVEL_TIMES = Symbol('PickupTravelTimes');

/** Dispatchers' pauses of automatic dispatch (handoff 80). Inside the caller's unit. */
export interface DispatchPauseRepository {
  /** Pauses not ended by a dispatcher whose resume time, if any, is after `now`. */
  active(market: MarketContext, now: Temporal.Instant): Promise<DispatchPause[]>;
  findById(market: MarketContext, id: Id<'DispatchPause'>): Promise<DispatchPause | undefined>;
  insert(market: MarketContext, pause: DispatchPause): Promise<void>;
  /**
   * Pauses not ended whose resume time has come (at or before `now`), oldest first, at most
   * `limit`: the sweep ends them and audits each (Hassan L5).
   */
  lapsed(market: MarketContext, now: Temporal.Instant, limit: number): Promise<DispatchPause[]>;
  /** Ends a pause still open; false when it was ended already. */
  end(
    market: MarketContext,
    id: Id<'DispatchPause'>,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean>;
}
export const DISPATCH_PAUSES = Symbol('DispatchPauseRepository');

/**
 * Paid routing used per Market, month and provider (package 81): the monthly cap of Google's
 * route matrix, held in the database so it holds across API processes and restarts. Inside the
 * caller's read-write unit.
 */
export interface RoutingUsageRepository {
  /**
   * Adds `elements` to the month's count when the sum stays within `cap`, atomically (two
   * processes cannot both pass the cap); false, and nothing added, when it would not.
   */
  take(
    market: MarketContext,
    usage: {
      readonly month: string;
      readonly provider: 'google';
      readonly elements: number;
      readonly cap: number;
    },
  ): Promise<boolean>;
  /** The month's count, 0 when none was used. */
  used(market: MarketContext, month: string, provider: 'google'): Promise<number>;
}
export const ROUTING_USAGE = Symbol('RoutingUsageRepository');

/** Couriers kept out of automatic dispatch (handoff 80). Inside the caller's unit. */
export interface CourierHoldRepository {
  /** Of these couriers, those held. */
  held(market: MarketContext, courierIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Every held courier, at most `limit`. */
  list(
    market: MarketContext,
    limit: number,
  ): Promise<{ courierId: string; setAt: Temporal.Instant }[]>;
  /** Holds or releases; answers whether anything changed. */
  set(
    market: MarketContext,
    courierId: Id<'Courier'>,
    held: boolean,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean>;
}
export const COURIER_HOLDS = Symbol('CourierHoldRepository');

/** Smart dispatch's monitoring (handoff 80, package 58 registry). Counts and seconds only. */
export interface SmartDispatchMetrics {
  /** A shadow choice was compared with what dispatch did. */
  shadowCompared(
    marketId: MarketId,
    feature: 'scoring' | 'direct' | 'batch' | 'soon-free' | 'stacked',
    agreed: boolean,
  ): void;
  /** A courier who carries a job was given the next (handoff 82). */
  busyChosen(marketId: MarketId, kind: 'soon-free' | 'stacked'): void;
  /** A batch matched this many jobs (handoff 82). */
  batchRun(marketId: MarketId, jobs: number, matched: number): void;
  /** A wave, suggestion or direct assignment went out on this ETA source. */
  etaSource(marketId: MarketId, kind: 'straight' | 'osrm' | 'google'): void;
  /** Road routing failed and dispatch fell back to the straight line. */
  etaFallback(marketId: MarketId, source: 'osrm' | 'google'): void;
  /** Seconds from offer to accept. */
  timeToAccept(marketId: MarketId, seconds: number): void;
  /** Actual seconds from assignment to pickup minus the ETA dispatch expected. */
  pickupEtaError(marketId: MarketId, seconds: number): void;
  /** A job ended exhausted, or was assigned (for the exhausted share). */
  jobEnded(marketId: MarketId, outcome: 'assigned' | 'exhausted'): void;
  /** An assignment went to an employee or a contractor (employee utilisation). */
  assignedTo(marketId: MarketId, employed: boolean, method: 'offer' | 'direct' | 'manual'): void;
}
export const SMART_DISPATCH_METRICS = Symbol('SmartDispatchMetrics');

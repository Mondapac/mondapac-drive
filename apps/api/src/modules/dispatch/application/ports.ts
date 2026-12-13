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
import type { DispatchJob, JobStatus } from '../domain/dispatch-job';
import type { DispatchSettings } from '../domain/dispatch-settings';
import type { AvailableCourier, DispatchRequirements, NearbyCourier } from '../domain/matching';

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
  /** The open jobs whose next action is due at `now`, oldest first. */
  findDue(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<Id<'DispatchJob'>[]>;
  /**
   * Jobs held for a dispatcher by manual dispatch (OFFERING with no next action), oldest first:
   * the sweep resumes them once the Market is automatic again.
   */
  findParked(market: MarketContext, limit: number): Promise<Id<'DispatchJob'>[]>;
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
  findEligibleCouriers(
    context: CallContext,
    needs: DispatchRequirements,
  ): Promise<readonly AvailableCourier[]>;
}
export const COURIER_AVAILABILITY = Symbol('CourierAvailability');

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
}

/**
 * What the signed-in courier will earn for an offered delivery (payouts' `EarningsQuote`), asked
 * as the courier; null when there is nothing to show (an employee, no payee profile, no rate).
 */
export interface OfferEarnings {
  forOffer(context: CallContext, offer: OfferToPrice): Promise<Money | null>;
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
    readonly method: 'offer' | 'manual';
    readonly at: Temporal.Instant;
  } | null;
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

import type { Id, MarketContext, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { CourierState } from '../domain/courier';
import type { CourierJob } from '../domain/courier-job';
import type { CourierStatus } from '../domain/courier-status';
import type { RosterPresence } from '../domain/roster-presence';
import type { DocumentRequirement, MarketFleetRules } from '../domain/fleet-rules';
import type { Temperature, Vehicle, VehicleType } from '../domain/vehicle';
import type { CourierMessage } from '../domain/courier-message';
import type { DeliveryActivity, DemandHour, OfferOutcome } from '../domain/delivery-activity';
import type { PerformanceCounts } from '../domain/performance';
import type { PlannedShiftState, PublishedShift } from '../domain/shift-plan';

/**
 * The couriers of one Market. Every method runs inside the caller's unit of work
 * (`platform/unit-of-work`): reads in a read-only or read-write unit, writes in a read-write one.
 */
export interface CourierRepository {
  findById(market: MarketContext, id: Id<'Courier'>): Promise<CourierState | undefined>;
  findByActorId(market: MarketContext, actorId: string): Promise<CourierState | undefined>;
  /** The couriers of these accounts in the Market, whatever their standing. */
  findByActorIds(market: MarketContext, actorIds: readonly string[]): Promise<CourierState[]>;
  /**
   * Inserts a newly registered courier (version 1). Answers false, and writes nothing, when the
   * account already has a courier profile in this Market.
   */
  insert(market: MarketContext, courier: CourierState): Promise<boolean>;
  /**
   * Saves `courier` (version n + 1) over version n, with its new and changed vehicles and
   * documents. Throws `StaleAggregateError` when the stored version is no longer n.
   */
  update(market: MarketContext, courier: CourierState): Promise<void>;
  /**
   * A page of the Market's couriers in id order (UUIDv7, so oldest first), after `after`,
   * optionally of one standing, one service area and one presence (see {@link RosterPresence}).
   */
  list(
    market: MarketContext,
    query: {
      readonly status?: CourierStatus;
      readonly serviceArea?: string;
      readonly presence?: RosterPresence;
      readonly after?: Id<'Courier'>;
      readonly limit: number;
    },
  ): Promise<CourierState[]>;
  /**
   * A page of the Market's vehicles in id order (oldest first), after `after`, optionally of one
   * type, in use or not, and with or without a cold box.
   */
  listVehicles(
    market: MarketContext,
    query: {
      readonly type?: VehicleType;
      readonly active?: boolean;
      readonly coldChain?: boolean;
      readonly after?: Id<'Vehicle'>;
      readonly limit: number;
    },
  ): Promise<VehicleListRow[]>;
  /** The active employed couriers (in one service area when given), with their vehicles. */
  findActiveEmployees(market: MarketContext, serviceArea?: string): Promise<CourierState[]>;
  /**
   * A page of the Market's verified documents that expire before `before` (already expired
   * ones too), of couriers not offboarded, soonest first then by id, after the document `after`.
   */
  expiringDocuments(
    market: MarketContext,
    query: {
      readonly before: Temporal.Instant;
      readonly after?: Id<'CourierDocument'>;
      readonly limit: number;
    },
  ): Promise<ExpiringDocument[]>;
  /** Which of these file keys a document row of the Market names, in any tenant. */
  namedFileKeys(market: MarketContext, fileKeys: readonly string[]): Promise<Set<string>>;
  /**
   * Adds one to the version of the couriers of these accounts, changing nothing else: a change of
   * a courier's jobs then conflicts with a shift change read before it (handoff 31, Hassan M1).
   */
  touch(market: MarketContext, actorIds: readonly string[]): Promise<void>;
  /** The active couriers who are online in a service area, with their vehicles and documents. */
  /** `withOnDelivery`: couriers on a delivery too (handoff 82: soon free, stacking). */
  findOnlineInArea(
    market: MarketContext,
    serviceAreaCode: string,
    options?: { readonly withOnDelivery?: boolean },
  ): Promise<CourierState[]>;
}
export const COURIER_REPOSITORY = Symbol('CourierRepository');

/** A verified document that runs out soon, with whose it is. */
/** One vehicle of the Market's vehicle list, with its courier and registration expiry. */
export interface VehicleListRow extends Vehicle {
  readonly courierId: Id<'Courier'>;
  /** The courier's identity account id. */
  readonly accountId: string;
  readonly courierStatus: CourierStatus;
  readonly serviceAreaCode: string;
  /** The earliest expiry of the vehicle's verified documents, if any expires. */
  readonly documentsExpireAt?: Temporal.Instant;
}

export interface ExpiringDocument {
  readonly documentId: Id<'CourierDocument'>;
  readonly courierId: Id<'Courier'>;
  /** The courier's identity account id. */
  readonly accountId: string;
  /** The Market's code of the document. */
  readonly type: string;
  readonly expiresAt: Temporal.Instant;
}

/**
 * Fleet's view of the deliveries couriers carry (`CourierJob`), kept by the subscriber to
 * delivery's events. Runs inside the caller's unit of work, like {@link CourierRepository}.
 */
export interface CourierJobRepository {
  find(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<CourierJob | undefined>;
  /**
   * Writes `job` over the stored one, which had `previousVersion` (undefined: none yet). Throws
   * `StaleAggregateError` when another event of the delivery was applied in between, so the
   * event is retried and reads the job again.
   */
  save(market: MarketContext, job: CourierJob, previousVersion: number | undefined): Promise<void>;
}
export const COURIER_JOB_REPOSITORY = Symbol('CourierJobRepository');

/** The fleet rules and service areas of the Markets this deployment hosts. */
export interface FleetRulesProvider {
  /** The rules of a hosted Market; the request's Market is always hosted. */
  get(marketId: MarketId): MarketFleetRules;
  /** Whether the Market has a service area with this code. */
  hasServiceArea(marketId: MarketId, code: string): boolean;
  /** The Market's IANA time zone (`timezone` of its file): shifts are planned in local days. */
  timeZone(marketId: MarketId): string;
  /** What the courier app shows in the Market. */
  courierAppSettings(marketId: MarketId): CourierAppSettings;
}

/** The Market settings the courier app runs on (the app's `CourierSettings`). */
export interface CourierAppSettings {
  readonly marketId: MarketId;
  readonly locale: string;
  readonly currency: string;
  readonly distanceUnit: 'km' | 'mi';
  /** E.164. */
  readonly supportPhone: string;
  /** How long a courier has to accept an offer (dispatch's offer timeout). */
  readonly offerAcceptSeconds: number;
  readonly coldChain: {
    readonly chilled: { readonly maxCelsius: number };
    readonly frozen: { readonly maxCelsius: number };
  };
  // What onboarding asks of a new courier (package 38): where they may work, with what, and the
  // documents the Market requires.
  /** The Market's service areas that take deliveries. */
  readonly serviceAreas: readonly { readonly code: string }[];
  /** The vehicle types the Market offers, with the rate card's default capacity. */
  readonly vehicleClasses: readonly {
    readonly type: VehicleType;
    readonly maxWeightGrams: number;
    readonly maxVolumeLitres: number;
    readonly temperatures: readonly Temperature[];
  }[];
  readonly documents: readonly DocumentRequirement[];
  /** The document that proves a contractor's business registration, or null. */
  readonly businessIdDocumentType: string | null;
}
export const FLEET_RULES = Symbol('FleetRulesProvider');

/** A courier job still open long after its courier was assigned (handoff 58 item 3). */
export interface OpenCourierJob {
  readonly deliveryId: Id<'Delivery'>;
  readonly assignedAt: Temporal.Instant;
}

/**
 * Counts for operations monitoring (handoff 58): ids, times and counts only, never a courier's
 * name, contact or position. Runs inside the caller's read-only unit.
 */
export interface FleetHealthReads {
  /** Couriers of the Market per shift state, for the states other than `offline`. */
  couriersOnShift(market: MarketContext): Promise<Readonly<Record<string, number>>>;
  /** Open jobs assigned before `before`, oldest first, at most `limit`; and how many in all. */
  openJobsAssignedBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<{ readonly total: number; readonly oldest: readonly OpenCourierJob[] }>;
}
export const FLEET_HEALTH_READS = Symbol('FleetHealthReads');

// ---------------------------------------------------------------------------------------------
// Handoff 66: shift plans, the performance read model and courier messages.

/** The shift-plan weeks and shifts of one Market. Runs inside the caller's unit of work. */
export interface ShiftPlanRepository {
  /** The shifts of the seven days from `week` (a Monday), optionally of one area, by date and id. */
  shiftsOfWeek(
    market: MarketContext,
    week: string,
    serviceArea?: string,
  ): Promise<PlannedShiftState[]>;
  findShift(market: MarketContext, id: Id<'PlannedShift'>): Promise<PlannedShiftState | undefined>;
  /** The courier's shift of one date, if any. */
  findShiftOf(
    market: MarketContext,
    courierId: Id<'Courier'>,
    date: string,
  ): Promise<PlannedShiftState | undefined>;
  /**
   * Writes a shift: a new one (`previousVersion` undefined) or over the stored version. Throws
   * `StaleAggregateError` when the shift changed meanwhile (or the courier-day was taken).
   */
  saveShift(
    market: MarketContext,
    shift: PlannedShiftState,
    previousVersion: number | undefined,
  ): Promise<void>;
  deleteShift(market: MarketContext, id: Id<'PlannedShift'>): Promise<boolean>;
  /** Inserts shifts for courier-days still empty; answers how many were inserted. */
  insertMissing(market: MarketContext, shifts: readonly PlannedShiftState[]): Promise<number>;
  /** The publication state of these weeks (a week never touched has no row). */
  weeks(market: MarketContext, weeks: readonly string[]): Promise<ShiftPlanWeekState[]>;
  /** Marks a week changed at `now` (creating its row). */
  markChanged(market: MarketContext, week: string, now: Temporal.Instant): Promise<void>;
  /** Publishes a week: its snapshot becomes what couriers see. */
  publish(
    market: MarketContext,
    week: string,
    snapshot: readonly PublishedShift[],
    now: Temporal.Instant,
  ): Promise<void>;
}
export const SHIFT_PLAN_REPOSITORY = Symbol('ShiftPlanRepository');

/** A week's publication state. */
export interface ShiftPlanWeekState {
  readonly week: string;
  readonly publishedAt?: Temporal.Instant;
  readonly changedAt: Temporal.Instant;
  /** Changed after the last publish. */
  readonly dirty: boolean;
  readonly snapshot?: readonly PublishedShift[];
}

/** The reads of the performance and coverage figures: SQL aggregates, ids and counts only. */
export interface PerformanceReads {
  /** The counts and means of one courier (by account id) over [from, to). */
  figures(
    market: MarketContext,
    accountId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<PerformanceCounts>;
  /** Bookings per UTC hour in [from, to). */
  demandHours(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly DemandHour[]>;
}
export const PERFORMANCE_READS = Symbol('PerformanceReads');

/** The read model's writes and its retention purge. Runs inside the caller's read-write unit. */
export interface ActivityRepository {
  findDelivery(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryActivity | undefined>;
  /**
   * Writes `activity` over the stored row, which had `previousRevision` (undefined: none yet).
   * Throws `StaleAggregateError` when another event of the delivery was applied in between.
   */
  saveDelivery(
    market: MarketContext,
    activity: DeliveryActivity,
    previousRevision: number | undefined,
  ): Promise<void>;
  /** Records that an offer was sent; idempotent, in any order with its outcome. */
  recordOfferSent(
    market: MarketContext,
    offerId: string,
    courierAccountId: string,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Records how an offer ended; the first outcome wins. */
  recordOfferOutcome(
    market: MarketContext,
    offerId: string,
    courierAccountId: string,
    outcome: OfferOutcome,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Adds one booking to the UTC hour that starts at `hourStart`. */
  addBooking(market: MarketContext, hourStart: Temporal.Instant): Promise<void>;
  /** Deletes the rows older than each cut-off; answers how many of each. */
  purge(
    market: MarketContext,
    before: {
      readonly activity: Temporal.Instant;
      readonly demand: Temporal.Instant;
      readonly messages: Temporal.Instant;
    },
  ): Promise<{ readonly activity: number; readonly demand: number; readonly messages: number }>;
}
export const ACTIVITY_REPOSITORY = Symbol('ActivityRepository');

/** The messages operators sent couriers. Runs inside the caller's unit of work. */
export interface CourierMessageRepository {
  insert(market: MarketContext, message: CourierMessage): Promise<void>;
  /** The courier's last `limit` messages, newest first. */
  latestOf(
    market: MarketContext,
    courierId: Id<'Courier'>,
    limit: number,
  ): Promise<CourierMessage[]>;
}
export const COURIER_MESSAGE_REPOSITORY = Symbol('CourierMessageRepository');

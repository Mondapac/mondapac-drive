import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Money,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { Activity, Evidence } from '../domain/evidence';
import type {
  DeliveryFacts,
  Incident,
  IncidentRules,
  IncidentStatus,
  IncidentType,
  Resolution,
} from '../domain/incident';

export interface IncidentFilter {
  readonly status?: IncidentStatus;
  readonly type?: IncidentType;
  /** Open or under investigation and past due at this instant. */
  readonly overdueAt?: Temporal.Instant;
  readonly deliveryId?: string;
  readonly ownerId?: string;
  /** Only incidents reported by this reporter (a courier or merchant reading its own). */
  readonly reportedBy?: string;
  /** Only incidents of this merchant's deliveries. */
  readonly merchantId?: string;
  readonly skip: number;
  readonly take: number;
}

/** One incident of a period, as the report counts it. */
export interface IncidentFact {
  readonly type: IncidentType;
  readonly sellerName: string | null;
  readonly courierId: string | null;
  readonly status: IncidentStatus;
  readonly resolution: Resolution | null;
  readonly creditApproved: bigint;
  readonly reportedAt: Temporal.Instant;
  readonly resolvedAt: Temporal.Instant | null;
  readonly dueAt: Temporal.Instant;
}

/** The most incidents a report reads. */
export const REPORT_INCIDENT_CAP = 20_000;

/**
 * The incidents of one Market, inside the caller's unit of work (writes in a read-write unit).
 * Evidence and activity are append-only.
 */
export interface IncidentRepository {
  /** False, and nothing written, when the reporter's idempotency key is taken. */
  insert(market: MarketContext, incident: Incident): Promise<boolean>;
  findById(market: MarketContext, id: Id<'Incident'>): Promise<Incident | undefined>;
  findByKey(market: MarketContext, reportedBy: string, key: string): Promise<Incident | undefined>;
  /** False when the stored version is not `expectedVersion`, or another incident holds a credit on the delivery. */
  update(market: MarketContext, incident: Incident, expectedVersion: number): Promise<boolean>;
  /** Newest first. */
  list(
    market: MarketContext,
    filter: IncidentFilter,
  ): Promise<{ readonly incidents: Incident[]; readonly total: number }>;
  /** Whether another incident of the delivery holds a pending or approved credit. */
  creditHeld(market: MarketContext, deliveryId: string, except: Id<'Incident'>): Promise<boolean>;
  /** Reported at or after `since` and before `until`, at most {@link REPORT_INCIDENT_CAP} + 1. */
  reportedBetween(
    market: MarketContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<IncidentFact[]>;
  /** Incidents open or under investigation, and how many of them are past due. */
  openCounts(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<{ readonly open: number; readonly overdue: number }>;
  addEvidence(
    market: MarketContext,
    incidentId: string,
    evidence: readonly Evidence[],
  ): Promise<void>;
  evidenceOf(market: MarketContext, incidentId: string): Promise<Evidence[]>;
  addActivity(
    market: MarketContext,
    incidentId: string,
    activity: readonly Activity[],
  ): Promise<void>;
  activityOf(market: MarketContext, incidentId: string): Promise<Activity[]>;
}
export const INCIDENT_REPOSITORY = Symbol('IncidentRepository');

/** The delivery facts an incident copies (delivery's `DeliveryIncidentFacts`). */
export interface DeliveryLookup {
  /** Undefined when the delivery is missing or not the caller's to report on. */
  factsOf(context: CallContext, deliveryId: string): Promise<DeliveryFacts | undefined>;
}
export const DELIVERY_LOOKUP = Symbol('DeliveryLookup');

/** What billing can still credit on a delivery (billing's `DeliveryCreditRoom`). */
export interface CreditRoomRead {
  remainingOn(context: CallContext, deliveryId: string): Promise<bigint>;
}
export const CREDIT_ROOM = Symbol('CreditRoomRead');

/** An admin's adjustment of a courier's balance (payouts' `RecordAdjustment`). */
export interface CourierAdjuster {
  adjust(
    context: CallContext,
    input: { readonly courierId: string; readonly amount: Money; readonly key: string },
  ): Promise<
    Result<{ readonly entryId: string }, { readonly code: string; readonly message: string }>
  >;
}
export const COURIER_ADJUSTER = Symbol('CourierAdjuster');

/** Deliveries of a period (reporting's `DeliveryVolumes`). */
export interface VolumeRead {
  volumes(
    context: CallContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<{
    readonly total: number;
    readonly bySeller: ReadonlyMap<string, number>;
    readonly byCourier: ReadonlyMap<string, number>;
  }>;
}
export const VOLUME_READ = Symbol('VolumeRead');

export interface IncidentSettings {
  readonly rules: IncidentRules;
  readonly timezone: string;
}

/** The Market's incident rules in force (never cached: they change in the panel). */
export interface IncidentSettingsProvider {
  get(marketId: MarketId): IncidentSettings;
}
export const INCIDENT_SETTINGS = Symbol('IncidentSettingsProvider');

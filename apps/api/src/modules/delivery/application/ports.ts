import type { CustodyEntry } from '../domain/custody';
import type { ParcelLabel } from '../domain/parcel-labels';
import type { ScanStage } from '../domain/parcel-scanning';
import type { OrderPart } from '../domain/consolidation';
import type { DeliveryKind, ReturnTerms } from '../domain/returns';
import type { VerificationRequirement, VerificationResult } from '../domain/verification';
import type {
  CallContext,
  GeoPoint,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { ActivityKind } from '../domain/admin-operations';
import type { DeliveryException, DeliveryState, Stop } from '../domain/delivery';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { MarketDeliverySettings } from '../domain/market-settings';
import type { ServiceArea } from '../domain/service-area';
import type { ReadyFacts } from '../domain/sellers-sla';
import type { VehicleType } from '../domain/vehicle';

/**
 * The deliveries of one Market. Every method runs inside the caller's unit of work
 * (`platform/unit-of-work`): reads in a read-only or read-write unit, writes in a read-write one.
 */
export interface DeliveryRepository {
  findById(market: MarketContext, id: Id<'Delivery'>): Promise<DeliveryState | undefined>;
  /** The stops of the deliveries that exist among `ids`. */
  stopsOf(
    market: MarketContext,
    ids: readonly Id<'Delivery'>[],
  ): Promise<{ readonly id: Id<'Delivery'>; readonly pickup: Stop; readonly dropoff: Stop }[]>;
  findByExternalReference(
    market: MarketContext,
    merchantId: string,
    externalReference: string,
  ): Promise<DeliveryState | undefined>;
  /**
   * Inserts a new delivery (version 1) and its history. Answers false, and writes nothing, when
   * the merchant already booked this external reference. `checkoutFee` (minor units, package 67)
   * is what the marketplace charged its customer for delivery; it is stored with the delivery
   * and never part of its state.
   */
  insert(
    market: MarketContext,
    delivery: DeliveryState,
    checkoutFee?: bigint,
    recipientLanguage?: string,
    ready?: ReadyFacts,
  ): Promise<boolean>;
  /**
   * The recipient's language tag from the booking (`dropoff.language`), or null (none given, or
   * no such delivery). Stored beside the delivery, never part of its state.
   */
  recipientLanguageOf(market: MarketContext, id: Id<'Delivery'>): Promise<string | null>;
  /** The checkout fee reported at booking, or null (not reported, or no such delivery). */
  checkoutFeeOf(market: MarketContext, id: Id<'Delivery'>): Promise<bigint | null>;
  /**
   * Saves `delivery` over version `fromVersion` (by default the one before it: one step) and
   * appends its new history entries. Throws `StaleAggregateError` when the stored version is no
   * longer `fromVersion`.
   */
  update(market: MarketContext, delivery: DeliveryState, fromVersion?: number): Promise<void>;
  /**
   * Flags the delivery for a dispatcher while it is still in `whileStatus`, without a new version
   * (the flag is not a lifecycle step and publishes no event). Answers false, and writes nothing,
   * when the delivery is missing or has moved on. An assignment or a cancel clears the flag.
   */
  /**
   * Takes one of the delivery's `max` PIN attempts before the PIN is compared, without a new
   * version: answers the attempts used after it, or null when none is left. The update locks the
   * row until the unit ends, so parallel guesses queue and none slips past the limit. Run in the
   * read-write unit that compares the PIN (a matching PIN's attempt commits with the step).
   */
  claimPinAttempt(market: MarketContext, id: Id<'Delivery'>, max: number): Promise<number | null>;
  raiseException(
    market: MarketContext,
    id: Id<'Delivery'>,
    exception: DeliveryException,
    whileStatus: DeliveryStatus,
  ): Promise<boolean>;
  /**
   * Up to `limit` deliveries of the Market matching `filter`, newest first (by id: UUIDv7), whose
   * id is lower than `before` (all when absent). Summaries only: no stop contact or history.
   */
  list(market: MarketContext, filter: DeliveryListFilter): Promise<DeliverySummary[]>;
  /**
   * How many deliveries match `filter` (without `statuses`, `attention`, `before` and `limit`)
   * in each status, and how many of them need attention.
   */
  count(market: MarketContext, filter: DeliverySearch): Promise<DeliveryCounts>;
}

/** The search part of the list's filter: what narrows the rows, whatever tab is open. */
export interface DeliverySearch {
  readonly merchantId?: string;
  readonly courierId?: string;
  /**
   * Free text, lower case, without `%`, `_` or `\`: matched inside the reference, the drop-off
   * suburb, address and postcode. All digits (3 or more) also match the delivery number and the
   * end of the drop-off phone.
   */
  readonly text?: string;
  /** Part of the seller's (pickup contact's) name, lower case, without `%`, `_` or `\`. */
  readonly seller?: string;
  /** Booked at or after `from` and before `to`. */
  readonly bookedFrom?: Temporal.Instant;
  readonly bookedTo?: Temporal.Instant;
  /** A window that starts at or after `from` and before `to`. */
  readonly windowFrom?: Temporal.Instant;
  readonly windowTo?: Temporal.Instant;
}

/** What the operations panel filters the delivery list by; every field narrows. */
export interface DeliveryListFilter extends DeliverySearch {
  readonly statuses?: readonly DeliveryStatus[];
  /** Only the deliveries that need attention: an exception, or one of ATTENTION_STATUSES. */
  readonly attention?: boolean;
  /** The cursor: the last row of the previous page (past it in the list's order). */
  readonly before?: Id<'Delivery'>;
  /** Oldest first instead of newest first. */
  readonly oldest?: boolean;
  /**
   * By fee instead of booking time (`high` first or `low` first), booking order among equal
   * fees; `before` is still the last row of the previous page.
   */
  readonly byFee?: 'high' | 'low';
  readonly limit: number;
}

/** The matching deliveries per status, and how many need attention. */
export interface DeliveryCounts {
  readonly byStatus: Readonly<Partial<Record<DeliveryStatus, number>>>;
  readonly attention: number;
}

/**
 * One row of the delivery list: what a dispatcher needs to pick a delivery, without the stops'
 * addresses and contacts (personal data, read on the detail page only).
 */
export type DeliverySummary = Pick<
  DeliveryState,
  | 'id'
  | 'merchantId'
  | 'externalReference'
  | 'serviceAreaCode'
  | 'mode'
  | 'window'
  | 'status'
  | 'courierId'
  | 'exception'
  | 'createdAt'
> & {
  readonly vehicle: DeliveryState['quote']['vehicle'];
  readonly temperature: DeliveryState['parcel']['temperature'];
  readonly pickupPostcode: string;
  readonly dropoffPostcode: string;
  /** The stops' points rounded to 4 decimals (about 11 m): enough to pin them on the live map. */
  readonly pickupPoint: GeoPoint;
  readonly dropoffPoint: GeoPoint;
  readonly total: DeliveryState['quote']['total'];
  readonly number: number | null;
  readonly attempt: number;
  /** The drop-off suburb as the geocoder named it, when it did. */
  readonly dropoffSuburb?: string;
  /** The pickup contact: the marketplace seller the parcel comes from. */
  readonly sellerName: string;
  /** When the delivery was delivered, from its history. */
  readonly deliveredAt?: Temporal.Instant;
};
export const DELIVERY_REPOSITORY = Symbol('DeliveryRepository');

/** A distance between two stops, in whole metres, and whether it is an estimate. */
export interface MeasuredDistance {
  readonly metres: number;
  /** True when no road route answered in time: the straight line times a road factor. */
  readonly estimated: boolean;
}

/**
 * Road distance between two points for a vehicle. Always answers, within the Market's
 * `responseBudget.routeMs`: an estimate at worst.
 */
export interface DistanceProvider {
  distance(
    market: MarketContext,
    from: GeoPoint,
    to: GeoPoint,
    vehicle: VehicleType,
  ): Promise<MeasuredDistance>;
}
export const DISTANCE_PROVIDER = Symbol('DistanceProvider');

/** What {@link Geocoder} answers for an address it cannot place. */
export type GeocodeMiss = 'not-found' | 'unavailable';

/** Where a geocoded stop is: its point, and its suburb when the address itself was found. */
export interface LocatedStop {
  readonly point: GeoPoint;
  readonly suburb?: string;
  readonly precision?: 'address' | 'postcode';
}

/** Who asks for a lookup: the merchant, so one merchant cannot time another's cache entries. */
export interface GeocodeAsker {
  readonly merchantId: string | null;
}

/**
 * The point of a stop given by address and postcode, for a request without coordinates. The
 * point may be the postcode's centre when the address itself is not found.
 */
export interface Geocoder {
  locate(
    market: MarketContext,
    address: string,
    postcode: string,
    asker?: GeocodeAsker,
  ): Promise<LocatedStop | GeocodeMiss>;
}
export const GEOCODER = Symbol('Geocoder');

/** The delivery settings and service areas of the Markets this deployment hosts. */
export interface MarketSettingsProvider {
  /**
   * The settings of a hosted Market (the request's Market is always hosted): in force now, or at
   * an earlier instant (the waiting charge of a delivery uses the rate card of its delivery).
   */
  get(marketId: MarketId, at?: Temporal.Instant): MarketDeliverySettings;
  /** The service area a postcode is in, or undefined outside every area. */
  areaFor(marketId: MarketId, postcode: string): ServiceArea | undefined;
  /**
   * Whether a located point lies inside the boundary drawn for the area; true when the area has
   * no boundary (its postcodes decide alone).
   */
  areaCovers(marketId: MarketId, code: string, point: GeoPoint): boolean;
}
export const MARKET_SETTINGS = Symbol('MarketSettingsProvider');

/** Courier accounts as identity knows them. */
export interface CourierAccounts {
  /**
   * Whether the id names an active courier account of the Market, asked as the calling actor;
   * `undefined` when the actor may not ask (its role does not hold the courier view).
   */
  isActive(context: CallContext, accountId: string): Promise<boolean | undefined>;
}
export const COURIER_ACCOUNTS = Symbol('CourierAccounts');

/**
 * The recipient's proof-of-delivery PIN of each delivery. The PIN is derived from the delivery's
 * id with the deployment's secret key, so it is stored nowhere: a copy of the database tells
 * nothing about any PIN, and notifications can still read it to text the recipient.
 */
export interface RecipientPins {
  /** The delivery's PIN, `length` digits. */
  pinFor(market: MarketContext, deliveryId: Id<'Delivery'>, length: number): string;
  /** Whether `candidate` is the delivery's PIN, compared in constant time. */
  matches(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    length: number,
    candidate: string,
  ): boolean;
}
export const RECIPIENT_PINS = Symbol('RecipientPins');

/** The media types a proof photo may have, read from its first bytes. */
export type ProofPhotoMediaType = 'image/jpeg' | 'image/png';

/** One proof photo: its bytes are in object storage under a key only the server knows. */
export interface ProofPhoto {
  readonly id: Id<'ProofPhoto'>;
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly mediaType: ProofPhotoMediaType;
  readonly sizeBytes: number;
  readonly storageKey: string;
  readonly createdAt: Temporal.Instant;
}

/** The proof photos of a Market's deliveries, inside the caller's unit of work. */
export interface ProofPhotoRepository {
  insert(market: MarketContext, photo: ProofPhoto): Promise<void>;
  /** How many photos the delivery has. */
  countFor(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<number>;
  /** The delivery's photos, oldest first. */
  listFor(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<ProofPhoto[]>;
  /** One photo of the delivery, or undefined. */
  findFor(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    photoId: Id<'ProofPhoto'>,
  ): Promise<ProofPhoto | undefined>;
  /** Whether the photo exists and this courier uploaded it for this delivery. */
  belongsTo(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    photoId: Id<'ProofPhoto'>,
  ): Promise<boolean>;
}
export const PROOF_PHOTOS = Symbol('ProofPhotoRepository');

/** One entry of a delivery's operations timeline. */
export interface DeliveryActivityEntry {
  readonly id: Id<'DeliveryActivity'>;
  readonly deliveryId: Id<'Delivery'>;
  readonly authorAccountId: string;
  readonly kind: ActivityKind;
  /** The note, or the action's detail (a reason code, a delivery number); never a phone. */
  readonly body?: string;
  readonly createdAt: Temporal.Instant;
}

/** The operations timeline of a Market's deliveries, inside the caller's unit of work. */
export interface DeliveryActivityRepository {
  /**
   * Appends the entry. False, and nothing written, when a unique rule refuses it (a delivery's
   * second `credit-requested` entry).
   */
  insert(market: MarketContext, entry: DeliveryActivityEntry): Promise<boolean>;
  /** The delivery's newest `limit` entries, newest first. */
  listFor(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    limit: number,
  ): Promise<DeliveryActivityEntry[]>;
}
export const DELIVERY_ACTIVITY = Symbol('DeliveryActivityRepository');

/** A line the panel draws on a map: along the roads, or straight between the points. */
export interface MapLine {
  readonly source: 'road' | 'straight';
  readonly points: readonly GeoPoint[];
}

/**
 * The line through points in order for a vehicle (package 81): never throws, falls back to the
 * straight line. Bound to platform routing's road lines (self-hosted OSRM).
 */
export interface MapLines {
  lineThrough(
    market: MarketContext,
    points: readonly GeoPoint[],
    vehicle: VehicleType,
  ): Promise<MapLine>;
}
export const DELIVERY_MAP_LINES = Symbol('DeliveryMapLines');

/**
 * An AI suggestion (handoff 84): text a model wrote, labelled as such, or why none is offered.
 * The answer never changes a record or triggers anything.
 */
export type AiSuggestion =
  | { readonly ok: true; readonly text: string; readonly model: string }
  | { readonly ok: false; readonly reason: 'not-available' | 'failed' };

/** The delivery module's AI capability (bound in infrastructure/delivery-ai.ts). */
export interface DelayExplainer {
  /** Whether the explanation may be offered to this caller now. Never throws. */
  available(context: CallContext): Promise<boolean>;
  /** One explanation of the input (an allow-listed timeline). Never throws. */
  explain(context: CallContext, input: string): Promise<AiSuggestion>;
}
export const DELAY_EXPLAINER = Symbol('DELAY_EXPLAINER');

/** Parcel labels and the chain of custody (package 93), inside the caller's unit of work. */
export interface ParcelCustodyRepository {
  /** Stores a new delivery's parcels and their `labelled` entries. */
  insertLabels(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    labels: readonly ParcelLabel[],
    entries: readonly CustodyEntry[],
  ): Promise<void>;
  /** The delivery's parcels in booking order; empty for a delivery booked before package 93. */
  labelsOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<ParcelLabel[]>;
  append(market: MarketContext, entries: readonly CustodyEntry[]): Promise<void>;
  /** The delivery's newest 500 custody entries, oldest first (the panel's log). */
  entriesOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<CustodyEntry[]>;
  /**
   * Every entry of one stage and attempt, oldest first: what the scan guard decides on. Bounded
   * by the scan cap per stage and attempt, plus the dispatchers' overrides.
   */
  stageEntries(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    stage: ScanStage,
    attempt: number,
  ): Promise<CustodyEntry[]>;
  /**
   * Clears the position of up to `limit` entries recorded before `before` (retention of
   * personal data); answers how many.
   */
  clearPointsBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number>;
  /**
   * The number of another active delivery of this courier that has a parcel with this code
   * (stacked and multi-drop routes); undefined when none.
   */
  otherDeliveryWith(
    market: MarketContext,
    courierId: string,
    code: string,
    except: Id<'Delivery'>,
  ): Promise<number | undefined>;
}
export const PARCEL_CUSTODY = Symbol('ParcelCustodyRepository');

// Returns, multi-seller orders and the ID check at the door (package 102).

/** What a booking asked beyond a plain delivery, as stored once at booking. */
export interface DeliveryTerms {
  readonly deliveryId: Id<'Delivery'>;
  readonly merchantId: string;
  readonly kind: DeliveryKind;
  readonly return?: ReturnTerms;
  /** The merchant order of a multi-seller order. */
  readonly orderReference?: string;
  /** The item categories the booking named (none: an empty list). */
  readonly categories: readonly string[];
  /** The check the drop-off asks; absent when none. */
  readonly verification?: VerificationRequirement;
  readonly createdAt: Temporal.Instant;
}

/** One still-open part of a merchant order, in booking order. */
export interface StoredOrderPart extends OrderPart {
  readonly status: DeliveryStatus;
  readonly number?: number;
  readonly courierId?: string;
}

/** One ID check at the door, as kept. */
export interface IdCheckRecord extends VerificationResult {
  readonly id: Id<'IdCheck'>;
  readonly deliveryId: Id<'Delivery'>;
  readonly attempt: number;
  readonly courierId: string;
  readonly at: Temporal.Instant;
}

/** An ID photo's row; the bytes are in private object storage. */
export interface IdImageRecord {
  readonly id: Id<'IdImage'>;
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly mediaType: 'image/jpeg' | 'image/png';
  readonly sizeBytes: number;
  /** 1 to 3 (the most photos of a delivery), unique per delivery. */
  readonly slot: number;
  readonly createdAt: Temporal.Instant;
  readonly purgeAfter: Temporal.Instant;
  readonly purgedAt?: Temporal.Instant;
}

/**
 * `delivery.delivery_terms`, `delivery.id_checks` and `delivery.id_images`, in the caller's unit.
 * Terms and checks are append-only; an image row only gets `purgedAt`.
 */
export interface DeliveryTermsRepository {
  insert(market: MarketContext, terms: DeliveryTerms): Promise<void>;
  find(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<DeliveryTerms | undefined>;
  /**
   * The open parts (not delivered, returned or cancelled) of a merchant order, oldest booking
   * first; at most 20.
   */
  orderParts(
    market: MarketContext,
    merchantId: string,
    orderReference: string,
  ): Promise<StoredOrderPart[]>;
  /** The returns booked of a delivery, oldest first; at most 20. */
  returnsOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<Id<'Delivery'>[]>;
  insertCheck(market: MarketContext, check: IdCheckRecord): Promise<void>;
  /** The delivery's checks, oldest first; at most 50. */
  /** Oldest first; with `attempt`, that attempt's only. */
  checksOf(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    attempt?: number,
  ): Promise<IdCheckRecord[]>;
  /** Clears the ID's last four and expiry of the checks made before `before`; answers how many. */
  clearDocumentDetails(market: MarketContext, before: Temporal.Instant): Promise<number>;
  insertImage(market: MarketContext, image: IdImageRecord): Promise<void>;
  /** How many ID photos the delivery has (purged ones too). */
  countImages(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<number>;
  findImage(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    imageId: Id<'IdImage'>,
  ): Promise<IdImageRecord | undefined>;
  /** Up to `limit` photos not purged whose retention ended before `now`. */
  imagesDue(market: MarketContext, now: Temporal.Instant, limit: number): Promise<IdImageRecord[]>;
  markPurged(market: MarketContext, imageId: Id<'IdImage'>, at: Temporal.Instant): Promise<void>;
}

/** Another upload took the photo's slot at the same moment (Hassan L2). */
export class IdImageSlotTaken extends Error {
  constructor() {
    super('The ID photo slot was taken');
    this.name = 'IdImageSlotTaken';
  }
}
export const DELIVERY_TERMS = Symbol('DeliveryTermsRepository');

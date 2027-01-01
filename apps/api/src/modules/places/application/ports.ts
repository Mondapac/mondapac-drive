import type {
  CallContext,
  GeoPoint,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { Arrival } from '../domain/arrival';
import type { CourierPosition, Dwell } from '../domain/geofence';
import type { PinSample, Place, PlaceNote, PlaceRevision, StopKind } from '../domain/place';
import type { PlacesSettings } from '../domain/settings';

export interface PlaceListFilter {
  /** Lower case, without `%`, `_` or `\`: matched inside the address and postcode. */
  readonly text?: string;
  readonly before?: Id<'Place'>;
  readonly limit: number;
}

export interface PlaceRow {
  readonly place: Place;
  /** Notes not hidden. */
  readonly noteCount: number;
}

export interface PresenceRow extends Dwell {
  readonly deliveryId: Id<'Delivery'>;
  readonly stop: StopKind;
}

export interface PurgeCounts {
  readonly notes: number;
  readonly samples: number;
  readonly arrivals: number;
  readonly presence: number;
  readonly revisions: number;
  /** The places that lost pin samples, whose pins are computed again. */
  readonly samplePlaceIds: readonly Id<'Place'>[];
}

/** The `places` schema. Every method runs inside the caller's unit of work. */
export interface PlacesRepository {
  findByKey(market: MarketContext, addressKey: string): Promise<Place | undefined>;
  findById(market: MarketContext, id: Id<'Place'>): Promise<Place | undefined>;
  findByKeys(market: MarketContext, addressKeys: readonly string[]): Promise<Place[]>;
  /** False, and nothing written, when the address already has a place. */
  insert(market: MarketContext, place: Place): Promise<boolean>;
  /** Saves version n + 1 over n; throws `StaleAggregateError` otherwise. */
  save(market: MarketContext, place: Place): Promise<void>;
  /** Newest places first, by id. */
  list(market: MarketContext, filter: PlaceListFilter): Promise<PlaceRow[]>;

  /** A place's notes, newest first; `since` leaves older ones out. */
  notesOf(
    market: MarketContext,
    placeId: Id<'Place'>,
    query: {
      readonly includeHidden: boolean;
      readonly since: Temporal.Instant;
      readonly limit: number;
    },
  ): Promise<PlaceNote[]>;
  addNote(market: MarketContext, note: PlaceNote): Promise<void>;
  /** False when the place has no such visible note. */
  hideNote(
    market: MarketContext,
    placeId: Id<'Place'>,
    noteId: Id<'PlaceNote'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Notes of one courier on one place, hidden ones included, created at or after `since`. */
  countNotesBy(
    market: MarketContext,
    placeId: Id<'Place'>,
    authorAccountId: string,
    since: Temporal.Instant,
  ): Promise<number>;
  /** Deletes the place's notes but the newest `keep`. */
  trimNotes(market: MarketContext, placeId: Id<'Place'>, keep: number): Promise<void>;

  addRevision(market: MarketContext, revision: PlaceRevision): Promise<void>;
  /** Removes the gate codes the place's history holds. */
  clearRevisionCodes(market: MarketContext, placeId: Id<'Place'>): Promise<void>;

  samplesOf(market: MarketContext, placeId: Id<'Place'>): Promise<PinSample[]>;
  addSample(market: MarketContext, sample: PinSample): Promise<void>;
  deleteSamples(market: MarketContext, ids: readonly Id<'PinSample'>[]): Promise<void>;

  presences(market: MarketContext, limit: number): Promise<PresenceRow[]>;
  savePresence(market: MarketContext, row: PresenceRow): Promise<void>;
  deletePresence(market: MarketContext, deliveryId: Id<'Delivery'>, stop: StopKind): Promise<void>;

  findArrival(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    stop: StopKind,
    courierId: string,
  ): Promise<Arrival | undefined>;
  /** Inserts or updates the row of (delivery, stop, courier). */
  saveArrival(market: MarketContext, arrival: Arrival): Promise<void>;
  arrivalsOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<Arrival[]>;
  /** Arrivals detected at or after `since`, at most `limit`, newest first. */
  detectedSince(market: MarketContext, since: Temporal.Instant, limit: number): Promise<Arrival[]>;

  /** Deletes at most `batch` rows of each kind past its cutoff. */
  purge(
    market: MarketContext,
    cutoffs: { readonly retention: Temporal.Instant; readonly presence: Temporal.Instant },
    batch: number,
  ): Promise<PurgeCounts>;
}
export const PLACES_REPOSITORY = Symbol('PlacesRepository');

/** The stored key of an address. */
export interface PlaceKeys {
  of(
    address: string,
    postcode: string,
  ): { readonly addressKey: string; readonly searchText: string };
}
export const PLACE_KEYS = Symbol('PlaceKeys');

/** Gate codes at rest, under the place's own data key. */
export interface AccessCodes {
  /**
   * The code encrypted. Makes the place's key when `hasKey` is false, so it runs in the open
   * read-write unit that saves the place.
   */
  seal(market: MarketContext, placeId: Id<'Place'>, hasKey: boolean, code: string): Promise<string>;
  /** The code, or null when its key was destroyed. */
  open(market: MarketContext, placeId: Id<'Place'>, sealed: string): Promise<string | null>;
}
export const ACCESS_CODES = Symbol('AccessCodes');

export interface StopOfDelivery {
  readonly address: string;
  readonly postcode: string;
  readonly point: GeoPoint;
  readonly geocodePrecision: 'address' | 'postcode' | null;
}

export interface StopArrivalOfDelivery {
  readonly at: Temporal.Instant;
  readonly automatic: boolean;
}

export interface BothStops {
  readonly pickup: StopOfDelivery;
  readonly dropoff: StopOfDelivery;
}

/** A delivery as places needs it: its stops, without any contact. */
export interface JobStops {
  readonly status: string;
  readonly courierId: string | null;
  readonly pickup: StopOfDelivery;
  readonly dropoff: StopOfDelivery;
  readonly arrivals: {
    readonly pickup: StopArrivalOfDelivery | null;
    readonly dropoff: StopArrivalOfDelivery | null;
  };
}

/** The delivery module, as places reaches it. */
export interface DeliveryStops {
  /** As `forAdmin`, many at once; unknown ids are absent. */
  stopsForAdmin(
    context: CallContext,
    deliveryIds: readonly Id<'Delivery'>[],
  ): Promise<ReadonlyMap<string, BothStops>>;
  /** The calling courier's own running delivery; undefined for any other. */
  assignment(context: CallContext, deliveryId: Id<'Delivery'>): Promise<JobStops | undefined>;
  /** For an admin who may read deliveries; undefined when unknown (or not allowed). */
  forAdmin(context: CallContext, deliveryId: Id<'Delivery'>): Promise<JobStops | undefined>;
  /** The system read. */
  forSystem(context: CallContext, deliveryId: Id<'Delivery'>): Promise<JobStops | undefined>;
  /** Records an automatic arrival (system); false when the delivery had moved on. */
  recordArrival(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    stop: StopKind,
  ): Promise<boolean>;
  /** The courier takes an automatic arrival back, within `undoSeconds` of it. */
  undoArrival(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    stop: StopKind,
    undoSeconds: number,
  ): Promise<'undone' | 'expired' | 'refused'>;
}
export const DELIVERY_STOPS = Symbol('DeliveryStops');

export interface PresentCourier {
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly stop: StopKind;
  readonly arrived: boolean;
  readonly stopPoint: GeoPoint;
  readonly position: CourierPosition;
}

/** The tracking module, as places reaches it (system). */
export interface CourierTracking {
  presence(context: CallContext): Promise<readonly PresentCourier[]>;
  /** The calling courier's own latest reported position; null when none is held. */
  ownPosition(context: CallContext): Promise<CourierPosition | null>;
  positionAt(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    at: Temporal.Instant,
  ): Promise<{ readonly point: GeoPoint; readonly accuracyMetres: number } | null>;
}
export const COURIER_TRACKING = Symbol('CourierTracking');

export interface PlacesSettingsProvider {
  get(marketId: MarketId): PlacesSettings;
}
export const PLACES_SETTINGS = Symbol('PlacesSettings');

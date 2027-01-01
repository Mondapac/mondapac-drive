import type { GeoPoint, Id, MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import { Temporal as T } from '@mondapac-drive/shared-kernel';
import type { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import type {
  AccessCodes,
  CourierTracking,
  DeliveryStops,
  JobStops,
  PlaceListFilter,
  PlacesRepository,
  PresenceRow,
  PresentCourier,
} from '../../src/modules/places/application/ports';
import type { Arrival } from '../../src/modules/places/domain/arrival';
import type {
  PinSample,
  Place,
  PlaceNote,
  PlaceRevision,
  StopKind,
} from '../../src/modules/places/domain/place';
import type { CourierPosition } from '../../src/modules/places/domain/geofence';
import type { PlacesSettings } from '../../src/modules/places/domain/settings';
import {
  ConfigPlacesSettings,
  Sha256PlaceKeys,
} from '../../src/modules/places/infrastructure/places-adapters';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { fakeRunOnce } from './fake-run-once';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './test-config';

/** The places settings of the real AU file and the synthetic ZZ market. */
export const placesSettings = new ConfigPlacesSettings(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);

const key = (market: MarketContext, id: string) => `${market.marketId}:${id}`;
const mine = <V>(map: Map<string, V>, market: MarketContext): V[] =>
  [...map.entries()].filter(([k]) => k.startsWith(`${market.marketId}:`)).map(([, v]) => v);
const before = (a: Temporal.Instant, b: Temporal.Instant) => T.Instant.compare(a, b) < 0;

export class InMemoryPlacesRepository implements PlacesRepository {
  readonly places = new Map<string, Place>();
  readonly notes = new Map<string, PlaceNote>();
  readonly samples = new Map<string, PinSample>();
  readonly presence = new Map<string, PresenceRow>();
  readonly arrivals = new Map<string, Arrival>();

  findByKey(market: MarketContext, addressKey: string) {
    return Promise.resolve(mine(this.places, market).find((p) => p.addressKey === addressKey));
  }
  readonly revisions = new Map<string, PlaceRevision>();

  findByKeys(market: MarketContext, addressKeys: readonly string[]) {
    return Promise.resolve(
      mine(this.places, market).filter((p) => addressKeys.includes(p.addressKey)),
    );
  }
  countNotesBy(
    market: MarketContext,
    placeId: Id<'Place'>,
    authorAccountId: string,
    since: Temporal.Instant,
  ) {
    return Promise.resolve(
      mine(this.notes, market).filter(
        (n) =>
          n.placeId === placeId &&
          n.authorAccountId === authorAccountId &&
          !before(n.createdAt, since),
      ).length,
    );
  }
  trimNotes(market: MarketContext, placeId: Id<'Place'>, keep: number) {
    const old = mine(this.notes, market)
      .filter((n) => n.placeId === placeId)
      .reverse()
      .slice(keep);
    for (const note of old) this.notes.delete(key(market, note.id));
    return Promise.resolve();
  }
  addRevision(market: MarketContext, revision: PlaceRevision) {
    this.revisions.set(key(market, revision.id), revision);
    return Promise.resolve();
  }
  clearRevisionCodes(market: MarketContext, placeId: Id<'Place'>) {
    for (const row of mine(this.revisions, market).filter((r) => r.placeId === placeId)) {
      this.revisions.set(key(market, row.id), { ...row, accessCodeSealed: null });
    }
    return Promise.resolve();
  }
  findById(market: MarketContext, id: Id<'Place'>) {
    return Promise.resolve(this.places.get(key(market, id)));
  }
  async insert(market: MarketContext, place: Place) {
    if (await this.findByKey(market, place.addressKey)) return false;
    this.places.set(key(market, place.id), place);
    return true;
  }
  save(market: MarketContext, place: Place) {
    if (this.places.get(key(market, place.id))?.version !== place.version - 1) {
      return Promise.reject(new StaleAggregateError('place', place.id));
    }
    this.places.set(key(market, place.id), place);
    return Promise.resolve();
  }
  list(market: MarketContext, filter: PlaceListFilter) {
    const rows = mine(this.places, market)
      .filter((p) => filter.text === undefined || p.searchText.includes(filter.text))
      .filter((p) => filter.before === undefined || p.id < filter.before)
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, filter.limit);
    return Promise.resolve(
      rows.map((place) => ({
        place,
        noteCount: mine(this.notes, market).filter((n) => n.placeId === place.id && !n.hiddenAt)
          .length,
      })),
    );
  }
  notesOf(
    market: MarketContext,
    placeId: Id<'Place'>,
    query: { includeHidden: boolean; since: Temporal.Instant; limit: number },
  ) {
    return Promise.resolve(
      mine(this.notes, market)
        .filter((n) => n.placeId === placeId && !before(n.createdAt, query.since))
        .filter((n) => query.includeHidden || n.hiddenAt === null)
        .reverse()
        .slice(0, query.limit),
    );
  }
  addNote(market: MarketContext, note: PlaceNote) {
    this.notes.set(key(market, note.id), note);
    return Promise.resolve();
  }
  hideNote(
    market: MarketContext,
    placeId: Id<'Place'>,
    noteId: Id<'PlaceNote'>,
    at: Temporal.Instant,
  ) {
    const note = this.notes.get(key(market, noteId));
    if (note === undefined || note.placeId !== placeId || note.hiddenAt !== null) {
      return Promise.resolve(false);
    }
    this.notes.set(key(market, noteId), { ...note, hiddenAt: at });
    return Promise.resolve(true);
  }
  samplesOf(market: MarketContext, placeId: Id<'Place'>) {
    return Promise.resolve(mine(this.samples, market).filter((s) => s.placeId === placeId));
  }
  addSample(market: MarketContext, sample: PinSample) {
    this.samples.set(key(market, sample.id), sample);
    return Promise.resolve();
  }
  deleteSamples(market: MarketContext, ids: readonly Id<'PinSample'>[]) {
    for (const id of ids) this.samples.delete(key(market, id));
    return Promise.resolve();
  }
  presences(market: MarketContext, limit: number) {
    return Promise.resolve(mine(this.presence, market).slice(0, limit));
  }
  savePresence(market: MarketContext, row: PresenceRow) {
    this.presence.set(key(market, `${row.deliveryId}:${row.stop}`), row);
    return Promise.resolve();
  }
  deletePresence(market: MarketContext, deliveryId: Id<'Delivery'>, stop: StopKind) {
    this.presence.delete(key(market, `${deliveryId}:${stop}`));
    return Promise.resolve();
  }
  findArrival(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    stop: StopKind,
    courierId: string,
  ) {
    return Promise.resolve(this.arrivals.get(key(market, `${deliveryId}:${stop}:${courierId}`)));
  }
  saveArrival(market: MarketContext, row: Arrival) {
    this.arrivals.set(key(market, `${row.deliveryId}:${row.stop}:${row.courierId}`), row);
    return Promise.resolve();
  }
  arrivalsOf(market: MarketContext, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(mine(this.arrivals, market).filter((a) => a.deliveryId === deliveryId));
  }
  detectedSince(market: MarketContext, since: Temporal.Instant, limit: number) {
    return Promise.resolve(
      mine(this.arrivals, market)
        .filter((a) => a.detectedAt !== null && !before(a.detectedAt, since))
        .slice(0, limit),
    );
  }
  purge(
    market: MarketContext,
    cutoffs: { retention: Temporal.Instant; presence: Temporal.Instant },
    batch: number,
  ) {
    const drop = <V>(map: Map<string, V>, old: (value: V) => boolean) => {
      let count = 0;
      for (const [k, value] of map) {
        if (k.startsWith(`${market.marketId}:`) && old(value) && count < batch) {
          map.delete(k);
          count += 1;
        }
      }
      return count;
    };
    const samplePlaceIds = [
      ...new Set(
        mine(this.samples, market)
          .filter((x) => before(x.recordedAt, cutoffs.retention))
          .map((x) => x.placeId),
      ),
    ];
    return Promise.resolve({
      notes: drop(this.notes, (n) => before(n.createdAt, cutoffs.retention)),
      samples: drop(this.samples, (s) => before(s.recordedAt, cutoffs.retention)),
      arrivals: drop(this.arrivals, (a) => before(a.createdAt, cutoffs.retention)),
      presence: drop(this.presence, (p) => before(p.lastSeenAt, cutoffs.presence)),
      revisions: drop(this.revisions, (r) => before(r.changedAt, cutoffs.retention)),
      samplePlaceIds,
    });
  }
}

/** Gate codes "sealed" by a reversible prefix that names the Market and the place. */
export const fakeAccessCodes: AccessCodes = {
  seal: (market, placeId, _hasKey, code) =>
    Promise.resolve(`sealed:${market.marketId}:${placeId}:${code}`),
  open: (market, placeId, sealed) =>
    Promise.resolve(sealed.replace(`sealed:${market.marketId}:${placeId}:`, '')),
};

/** Deliveries as places sees them; `assignment` answers only the courier who has the job. */
export class FakeDeliveryStops implements DeliveryStops {
  readonly jobs = new Map<string, JobStops>();
  readonly recorded: string[] = [];
  refuseRecord = false;

  constructor(private readonly clock: FixedClock) {}

  assignment(context: Parameters<DeliveryStops['assignment']>[0], deliveryId: Id<'Delivery'>) {
    const job = this.jobs.get(deliveryId);
    const { actor } = context;
    const own = actor.kind === 'authenticated' && job?.courierId === actor.accountId;
    return Promise.resolve(own ? job : undefined);
  }
  stopsForAdmin(_context: unknown, deliveryIds: readonly Id<'Delivery'>[]) {
    return Promise.resolve(
      new Map(
        deliveryIds.flatMap((deliveryId) => {
          const job = this.jobs.get(deliveryId);
          return job === undefined ? [] : [[deliveryId, job] as const];
        }),
      ),
    );
  }
  forAdmin(_context: unknown, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(this.jobs.get(deliveryId));
  }
  forSystem(_context: unknown, deliveryId: Id<'Delivery'>) {
    return Promise.resolve(this.jobs.get(deliveryId));
  }
  recordArrival(_c: unknown, deliveryId: Id<'Delivery'>, courierId: string, stop: StopKind) {
    const job = this.jobs.get(deliveryId)!;
    if (this.refuseRecord || job.courierId !== courierId) return Promise.resolve(false);
    this.recorded.push(`${deliveryId}:${stop}`);
    this.jobs.set(deliveryId, {
      ...job,
      status: stop === 'pickup' ? 'AT_PICKUP' : 'AT_DROPOFF',
      arrivals: { ...job.arrivals, [stop]: { at: this.clock.now(), automatic: true } },
    });
    return Promise.resolve(true);
  }
  undoArrival(_c: unknown, deliveryId: Id<'Delivery'>, stop: StopKind) {
    const job = this.jobs.get(deliveryId)!;
    this.jobs.set(deliveryId, {
      ...job,
      status: stop === 'pickup' ? 'ASSIGNED' : 'PICKED_UP',
      arrivals: { ...job.arrivals, [stop]: null },
    });
    return Promise.resolve('undone' as const);
  }
}

export class FakeCourierTracking implements CourierTracking {
  present: PresentCourier[] = [];
  past: { point: GeoPoint; accuracyMetres: number } | null = null;
  presence() {
    return Promise.resolve(this.present);
  }
  own: CourierPosition | null = null;
  ownPosition() {
    return Promise.resolve(this.own);
  }
  positionAt() {
    return Promise.resolve(this.past);
  }
}

export function placesUnitOfWork(): UnitOfWork {
  return { run: (_market, work) => work(), runOnce: fakeRunOnce() };
}

export function placeIds() {
  let n = 0;
  return {
    next: <E extends string>() => {
      n += 1;
      return `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<E>;
    },
  };
}

export const placeKeys = new Sha256PlaceKeys();

/** The Market's settings with some leaves replaced. */
export function withSettings(
  base: PlacesSettings,
  patch: { [K in keyof PlacesSettings]?: Partial<PlacesSettings[K]> },
): PlacesSettings {
  return {
    autoArrival: { ...base.autoArrival, ...patch.autoArrival },
    notes: { ...base.notes, ...patch.notes },
    learnedPin: { ...base.learnedPin, ...patch.learnedPin },
    lowConfidence: { ...base.lowConfidence, ...patch.lowConfidence },
  };
}

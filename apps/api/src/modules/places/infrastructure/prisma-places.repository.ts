import { geoPoint, Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  PlaceListFilter,
  PlaceRow,
  PlacesRepository,
  PresenceRow,
  PurgeCounts,
} from '../application/ports';
import type { Arrival } from '../domain/arrival';
import type {
  PinSample,
  PinSource,
  Place,
  PlaceNote,
  PlaceRevision,
  StopKind,
} from '../domain/place';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optional = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);
const optionalDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);

const SELECT_PLACE = {
  id: true,
  addressKey: true,
  address: true,
  postcode: true,
  searchText: true,
  building: true,
  entrance: true,
  parking: true,
  accessCodeSealed: true,
  hasDataKey: true,
  pinLat: true,
  pinLng: true,
  pinSource: true,
  sampleCount: true,
  anchorLat: true,
  anchorLng: true,
  anchorGeocoded: true,
  createdAt: true,
  updatedAt: true,
  version: true,
} as const;

interface PlaceDbRow {
  readonly id: string;
  readonly addressKey: string;
  readonly address: string;
  readonly postcode: string;
  readonly searchText: string;
  readonly building: string | null;
  readonly entrance: string | null;
  readonly parking: string | null;
  readonly accessCodeSealed: string | null;
  readonly hasDataKey: boolean;
  readonly pinLat: number | null;
  readonly pinLng: number | null;
  readonly pinSource: string | null;
  readonly sampleCount: number;
  readonly anchorLat: number;
  readonly anchorLng: number;
  readonly anchorGeocoded: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

function readPlace(row: PlaceDbRow): Place {
  const { pinLat, pinLng, pinSource, anchorLat, anchorLng, id, createdAt, updatedAt, ...rest } =
    row;
  return {
    ...rest,
    id: id as Id<'Place'>,
    pin:
      pinLat === null || pinLng === null
        ? null
        : { point: geoPoint(pinLat, pinLng), source: pinSource as PinSource },
    anchor: geoPoint(anchorLat, anchorLng),
    createdAt: toInstant(createdAt),
    updatedAt: toInstant(updatedAt),
  };
}

/** What may change on a stored place (the column grants allow no other). */
function changeableColumns(place: Place) {
  return {
    building: place.building,
    entrance: place.entrance,
    parking: place.parking,
    accessCodeSealed: place.accessCodeSealed,
    hasDataKey: place.hasDataKey,
    pinLat: place.pin?.point.lat ?? null,
    pinLng: place.pin?.point.lng ?? null,
    pinSource: place.pin?.source ?? null,
    sampleCount: place.sampleCount,
    anchorLat: place.anchor.lat,
    anchorLng: place.anchor.lng,
    anchorGeocoded: place.anchorGeocoded,
    updatedAt: toDate(place.updatedAt),
    version: place.version,
  };
}

const SELECT_ARRIVAL = {
  deliveryId: true,
  stop: true,
  courierAccountId: true,
  mode: true,
  detectedAt: true,
  manualAt: true,
  applied: true,
  undoneAt: true,
  createdAt: true,
} as const;

interface ArrivalDbRow {
  readonly deliveryId: string;
  readonly stop: string;
  readonly courierAccountId: string;
  readonly mode: string | null;
  readonly detectedAt: Date | null;
  readonly manualAt: Date | null;
  readonly applied: boolean;
  readonly undoneAt: Date | null;
  readonly createdAt: Date;
}

const readArrival = (row: ArrivalDbRow): Arrival => ({
  deliveryId: row.deliveryId as Id<'Delivery'>,
  stop: row.stop as StopKind,
  courierId: row.courierAccountId,
  mode: row.mode as Arrival['mode'],
  detectedAt: optional(row.detectedAt),
  manualAt: optional(row.manualAt),
  applied: row.applied,
  undoneAt: optional(row.undoneAt),
  createdAt: toInstant(row.createdAt),
});

/**
 * {@link PlacesRepository} on the `places` schema, through the open unit's guarded client: every
 * `where` and every row pins the unit's Market and tenant.
 */
export class PrismaPlacesRepository implements PlacesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(market: MarketContext, addressKey: string) {
    const row = await this.prisma.tx(market).placesPlace.findFirst({
      where: { ...scopeOf(market), addressKey },
      select: SELECT_PLACE,
    });
    return row === null ? undefined : readPlace(row);
  }

  async findByKeys(market: MarketContext, addressKeys: readonly string[]) {
    if (addressKeys.length === 0) return [];
    const rows = await this.prisma.tx(market).placesPlace.findMany({
      where: { ...scopeOf(market), addressKey: { in: [...addressKeys] } },
      select: SELECT_PLACE,
      take: addressKeys.length,
    });
    return rows.map(readPlace);
  }

  async countNotesBy(
    market: MarketContext,
    placeId: Id<'Place'>,
    authorAccountId: string,
    since: Temporal.Instant,
  ) {
    return this.prisma.tx(market).placesNote.count({
      where: { ...scopeOf(market), placeId, authorAccountId, createdAt: { gte: toDate(since) } },
    });
  }

  async trimNotes(market: MarketContext, placeId: Id<'Place'>, keep: number) {
    const db = this.prisma.tx(market).placesNote;
    const old = await db.findMany({
      where: { ...scopeOf(market), placeId },
      select: { id: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: keep,
      take: 1000,
    });
    if (old.length === 0) return;
    await db.deleteMany({ where: { ...scopeOf(market), id: { in: old.map((row) => row.id) } } });
  }

  async addRevision(market: MarketContext, revision: PlaceRevision) {
    const { changedAt, ...rest } = revision;
    await this.prisma.tx(market).placesPlaceRevision.createMany({
      data: [{ ...scopeOf(market), ...rest, changedAt: toDate(changedAt) }],
    });
  }

  async clearRevisionCodes(market: MarketContext, placeId: Id<'Place'>) {
    await this.prisma.tx(market).placesPlaceRevision.updateMany({
      where: { ...scopeOf(market), placeId, accessCodeSealed: { not: null } },
      data: { accessCodeSealed: null },
    });
  }

  async findById(market: MarketContext, id: Id<'Place'>) {
    const row = await this.prisma.tx(market).placesPlace.findFirst({
      where: { ...scopeOf(market), id },
      select: SELECT_PLACE,
    });
    return row === null ? undefined : readPlace(row);
  }

  async insert(market: MarketContext, place: Place) {
    const created = await this.prisma.tx(market).placesPlace.createMany({
      data: [
        {
          ...scopeOf(market),
          id: place.id,
          addressKey: place.addressKey,
          address: place.address,
          postcode: place.postcode,
          searchText: place.searchText,
          createdAt: toDate(place.createdAt),
          ...changeableColumns(place),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async save(market: MarketContext, place: Place) {
    const updated = await this.prisma.tx(market).placesPlace.updateMany({
      where: { ...scopeOf(market), id: place.id, version: place.version - 1 },
      data: changeableColumns(place),
    });
    if (updated.count !== 1) throw new StaleAggregateError('place', place.id);
  }

  async list(market: MarketContext, filter: PlaceListFilter): Promise<PlaceRow[]> {
    const tx = this.prisma.tx(market);
    const rows = await tx.placesPlace.findMany({
      where: {
        ...scopeOf(market),
        ...(filter.text === undefined ? {} : { searchText: { contains: filter.text } }),
        ...(filter.before === undefined ? {} : { id: { lt: filter.before } }),
      },
      select: SELECT_PLACE,
      orderBy: { id: 'desc' },
      take: filter.limit,
    });
    if (rows.length === 0) return [];
    const counts = await tx.placesNote.groupBy({
      by: ['placeId'],
      where: { ...scopeOf(market), placeId: { in: rows.map((row) => row.id) }, hiddenAt: null },
      _count: { _all: true },
    });
    const byPlace = new Map(counts.map((group) => [group.placeId, group._count._all]));
    return rows.map((row) => ({ place: readPlace(row), noteCount: byPlace.get(row.id) ?? 0 }));
  }

  async notesOf(
    market: MarketContext,
    placeId: Id<'Place'>,
    query: { includeHidden: boolean; since: Temporal.Instant; limit: number },
  ): Promise<PlaceNote[]> {
    const rows = await this.prisma.tx(market).placesNote.findMany({
      where: {
        ...scopeOf(market),
        placeId,
        createdAt: { gte: toDate(query.since) },
        ...(query.includeHidden ? {} : { hiddenAt: null }),
      },
      select: {
        id: true,
        body: true,
        authorAccountId: true,
        createdAt: true,
        hiddenAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'PlaceNote'>,
      placeId,
      body: row.body,
      authorAccountId: row.authorAccountId,
      createdAt: toInstant(row.createdAt),
      hiddenAt: optional(row.hiddenAt),
    }));
  }

  async addNote(market: MarketContext, note: PlaceNote) {
    await this.prisma.tx(market).placesNote.createMany({
      data: [
        {
          ...scopeOf(market),
          id: note.id,
          placeId: note.placeId,
          body: note.body,
          authorAccountId: note.authorAccountId,
          createdAt: toDate(note.createdAt),
          hiddenAt: optionalDate(note.hiddenAt),
        },
      ],
    });
  }

  async hideNote(
    market: MarketContext,
    placeId: Id<'Place'>,
    noteId: Id<'PlaceNote'>,
    at: Temporal.Instant,
  ) {
    const updated = await this.prisma.tx(market).placesNote.updateMany({
      where: { ...scopeOf(market), placeId, id: noteId, hiddenAt: null },
      data: { hiddenAt: toDate(at) },
    });
    return updated.count === 1;
  }

  async samplesOf(market: MarketContext, placeId: Id<'Place'>): Promise<PinSample[]> {
    const rows = await this.prisma.tx(market).placesPinSample.findMany({
      where: { ...scopeOf(market), placeId },
      select: {
        id: true,
        kind: true,
        lat: true,
        lng: true,
        authorAccountId: true,
        recordedAt: true,
      },
      orderBy: { recordedAt: 'desc' },
      // Both kinds are trimmed to maxSamples (at most 100) on every write.
      take: 500,
    });
    return rows.map((row) => ({
      id: row.id as Id<'PinSample'>,
      placeId,
      kind: row.kind as PinSample['kind'],
      point: geoPoint(row.lat, row.lng),
      authorAccountId: row.authorAccountId,
      recordedAt: toInstant(row.recordedAt),
    }));
  }

  async addSample(market: MarketContext, sample: PinSample) {
    await this.prisma.tx(market).placesPinSample.createMany({
      data: [
        {
          ...scopeOf(market),
          id: sample.id,
          placeId: sample.placeId,
          kind: sample.kind,
          lat: sample.point.lat,
          lng: sample.point.lng,
          authorAccountId: sample.authorAccountId,
          recordedAt: toDate(sample.recordedAt),
        },
      ],
    });
  }

  async deleteSamples(market: MarketContext, ids: readonly Id<'PinSample'>[]) {
    if (ids.length === 0) return;
    await this.prisma.tx(market).placesPinSample.deleteMany({
      where: { ...scopeOf(market), id: { in: [...ids] } },
    });
  }

  async presences(market: MarketContext, limit: number): Promise<PresenceRow[]> {
    const rows = await this.prisma.tx(market).placesStopPresence.findMany({
      where: scopeOf(market),
      select: {
        deliveryId: true,
        stop: true,
        courierAccountId: true,
        since: true,
        lastSeenAt: true,
      },
      orderBy: { lastSeenAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      deliveryId: row.deliveryId as Id<'Delivery'>,
      stop: row.stop as StopKind,
      courierId: row.courierAccountId,
      since: toInstant(row.since),
      lastSeenAt: toInstant(row.lastSeenAt),
    }));
  }

  async savePresence(market: MarketContext, row: PresenceRow) {
    const db = this.prisma.tx(market).placesStopPresence;
    const data = {
      courierAccountId: row.courierId,
      since: toDate(row.since),
      lastSeenAt: toDate(row.lastSeenAt),
    };
    const updated = await db.updateMany({
      where: { ...scopeOf(market), deliveryId: row.deliveryId, stop: row.stop },
      data,
    });
    if (updated.count === 0) {
      await db.createMany({
        data: [{ ...scopeOf(market), deliveryId: row.deliveryId, stop: row.stop, ...data }],
        skipDuplicates: true,
      });
    }
  }

  async deletePresence(market: MarketContext, deliveryId: Id<'Delivery'>, stop: StopKind) {
    await this.prisma.tx(market).placesStopPresence.deleteMany({
      where: { ...scopeOf(market), deliveryId, stop },
    });
  }

  async findArrival(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    stop: StopKind,
    courierId: string,
  ) {
    const row = await this.prisma.tx(market).placesGeofenceArrival.findFirst({
      where: { ...scopeOf(market), deliveryId, stop, courierAccountId: courierId },
      select: SELECT_ARRIVAL,
    });
    return row === null ? undefined : readArrival(row);
  }

  async saveArrival(market: MarketContext, arrival: Arrival) {
    const db = this.prisma.tx(market).placesGeofenceArrival;
    const key = {
      ...scopeOf(market),
      deliveryId: arrival.deliveryId,
      stop: arrival.stop,
      courierAccountId: arrival.courierId,
    };
    const data = {
      mode: arrival.mode,
      detectedAt: optionalDate(arrival.detectedAt),
      manualAt: optionalDate(arrival.manualAt),
      applied: arrival.applied,
      undoneAt: optionalDate(arrival.undoneAt),
    };
    const updated = await db.updateMany({ where: key, data });
    if (updated.count === 0) {
      await db.createMany({ data: [{ ...key, ...data, createdAt: toDate(arrival.createdAt) }] });
    }
  }

  async arrivalsOf(market: MarketContext, deliveryId: Id<'Delivery'>) {
    const rows = await this.prisma.tx(market).placesGeofenceArrival.findMany({
      where: { ...scopeOf(market), deliveryId },
      select: SELECT_ARRIVAL,
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    return rows.map(readArrival);
  }

  async detectedSince(market: MarketContext, since: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).placesGeofenceArrival.findMany({
      where: { ...scopeOf(market), detectedAt: { gte: toDate(since) } },
      select: SELECT_ARRIVAL,
      orderBy: { detectedAt: 'desc' },
      take: limit,
    });
    return rows.map(readArrival);
  }

  async purge(
    market: MarketContext,
    cutoffs: { retention: Temporal.Instant; presence: Temporal.Instant },
    batch: number,
  ): Promise<PurgeCounts> {
    const tx = this.prisma.tx(market);
    const scope = scopeOf(market);
    const retention = toDate(cutoffs.retention);

    const notes = await tx.placesNote.findMany({
      where: { ...scope, createdAt: { lt: retention } },
      select: { id: true },
      take: batch,
    });
    if (notes.length > 0) {
      await tx.placesNote.deleteMany({
        where: { ...scope, id: { in: notes.map((row) => row.id) } },
      });
    }
    const samples = await tx.placesPinSample.findMany({
      where: { ...scope, recordedAt: { lt: retention } },
      select: { id: true, placeId: true },
      take: batch,
    });
    if (samples.length > 0) {
      await tx.placesPinSample.deleteMany({
        where: { ...scope, id: { in: samples.map((row) => row.id) } },
      });
    }
    const arrivals = await tx.placesGeofenceArrival.findMany({
      where: { ...scope, createdAt: { lt: retention } },
      select: { deliveryId: true, stop: true, courierAccountId: true },
      take: batch,
    });
    const deleted =
      arrivals.length === 0
        ? { count: 0 }
        : await tx.placesGeofenceArrival.deleteMany({
            where: { ...scope, OR: arrivals.map((row) => ({ ...row })) },
          });
    const revisions = await tx.placesPlaceRevision.findMany({
      where: { ...scope, changedAt: { lt: retention } },
      select: { id: true },
      take: batch,
    });
    if (revisions.length > 0) {
      await tx.placesPlaceRevision.deleteMany({
        where: { ...scope, id: { in: revisions.map((row) => row.id) } },
      });
    }
    const presence = await tx.placesStopPresence.deleteMany({
      where: { ...scope, lastSeenAt: { lt: toDate(cutoffs.presence) } },
    });
    return {
      notes: notes.length,
      samples: samples.length,
      arrivals: deleted.count,
      presence: presence.count,
      revisions: revisions.length,
      samplePlaceIds: [...new Set(samples.map((row) => row.placeId as Id<'Place'>))],
    };
  }
}

const scopeOf = (market: MarketContext) => ({
  marketId: market.marketId,
  tenantId: market.tenantId,
});

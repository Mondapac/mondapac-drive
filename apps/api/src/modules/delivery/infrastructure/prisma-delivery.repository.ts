import {
  geoPoint,
  money,
  Temporal,
  type Id,
  type MarketContext,
  type Money,
} from '@mondapac-drive/shared-kernel';
import type { ReadyFacts } from '../domain/sellers-sla';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  DeliveryCounts,
  DeliveryListFilter,
  DeliveryRepository,
  DeliverySearch,
  DeliverySummary,
} from '../application/ports';
import {
  ATTENTION_STATUSES,
  type DeliveryException,
  type DeliveryHistoryEntry,
  type DeliveryState,
  type ProofOfDelivery,
  type Stop,
} from '../domain/delivery';
import type { DeliveryEventType, DeliveryStatus } from '../domain/delivery-status';
import type { Temperature } from '../domain/parcel';
import type { DeliveryQuote } from '../domain/pricing';
import type { DeliveryMode } from '../domain/schedule';
import type { VehicleType } from '../domain/vehicle';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A stop as stored in the `pickup` and `dropoff` JSON columns; the point has its own columns. */
interface StoredStop {
  readonly address: string;
  readonly postcode: string;
  /** Absent on stops booked with a point, or stored before suburbs were kept. */
  readonly suburb?: string;
  readonly geocodePrecision?: 'address' | 'postcode';
  readonly contactName: string;
  readonly contactPhone: string;
  readonly notes?: string;
}

/** Money in JSON: the amount as decimal text, since JSON has no 64-bit integer. */
interface StoredMoney {
  readonly amount: string;
  readonly currency: string;
}

type SurchargePart = 'minimumFare' | 'peak' | 'weather' | 'holiday';
type RequiredPart = Exclude<keyof DeliveryQuote['breakdown'], SurchargePart | 'returnFee'>;

interface StoredQuote {
  readonly vehicle: VehicleType;
  readonly distanceMetres: number;
  /** Absent on quotes stored before it existed: those were road distances. */
  readonly distanceEstimated?: boolean;
  /** The surcharge parts are absent on quotes stored before them: they were zero. */
  readonly breakdown: Record<RequiredPart, StoredMoney> &
    Partial<Record<SurchargePart, StoredMoney>> & { readonly returnFee?: StoredMoney };
  readonly total: StoredMoney;
  readonly tax: StoredMoney;
}

const storedMoney = (value: Money): StoredMoney => ({
  amount: value.amount.toString(),
  currency: value.currency,
});
const readMoney = (value: StoredMoney): Money => money(BigInt(value.amount), value.currency);

function storedStop(stop: Stop): StoredStop {
  return {
    address: stop.address,
    postcode: stop.postcode,
    ...(stop.suburb === undefined ? {} : { suburb: stop.suburb }),
    ...(stop.geocodePrecision === undefined ? {} : { geocodePrecision: stop.geocodePrecision }),
    contactName: stop.contactName,
    contactPhone: stop.contactPhone,
    ...(stop.notes === undefined ? {} : { notes: stop.notes }),
  };
}

function storedQuote(quote: DeliveryQuote): StoredQuote {
  return {
    vehicle: quote.vehicle,
    distanceMetres: quote.distanceMetres,
    distanceEstimated: quote.distanceEstimated,
    breakdown: {
      base: storedMoney(quote.breakdown.base),
      distance: storedMoney(quote.breakdown.distance),
      coldChain: storedMoney(quote.breakdown.coldChain),
      scheduledDiscount: storedMoney(quote.breakdown.scheduledDiscount),
      minimumFare: storedMoney(quote.breakdown.minimumFare),
      peak: storedMoney(quote.breakdown.peak),
      weather: storedMoney(quote.breakdown.weather),
      holiday: storedMoney(quote.breakdown.holiday),
      ...(quote.breakdown.returnFee === undefined
        ? {}
        : { returnFee: storedMoney(quote.breakdown.returnFee) }),
    },
    total: storedMoney(quote.total),
    tax: storedMoney(quote.tax),
  };
}

function readQuote(stored: StoredQuote): DeliveryQuote {
  const part = (name: SurchargePart): Money => {
    const value = stored.breakdown[name];
    return value === undefined ? money(0n, stored.total.currency) : readMoney(value);
  };
  return {
    vehicle: stored.vehicle,
    distanceMetres: stored.distanceMetres,
    distanceEstimated: stored.distanceEstimated ?? false,
    breakdown: {
      base: readMoney(stored.breakdown.base),
      distance: readMoney(stored.breakdown.distance),
      coldChain: readMoney(stored.breakdown.coldChain),
      scheduledDiscount: readMoney(stored.breakdown.scheduledDiscount),
      minimumFare: part('minimumFare'),
      peak: part('peak'),
      weather: part('weather'),
      holiday: part('holiday'),
      ...(stored.breakdown.returnFee === undefined
        ? {}
        : { returnFee: readMoney(stored.breakdown.returnFee) }),
    },
    total: readMoney(stored.total),
    tax: readMoney(stored.tax),
  };
}

interface DeliveryRow {
  readonly id: string;
  readonly marketId: string;
  readonly merchantId: string;
  readonly externalReference: string;
  readonly displayReference: string | null;
  readonly serviceAreaCode: string;
  readonly status: string;
  readonly mode: string;
  readonly windowStart: Date | null;
  readonly windowEnd: Date | null;
  readonly pickup: Prisma.JsonValue;
  readonly dropoff: Prisma.JsonValue;
  readonly pickupLat: number;
  readonly pickupLng: number;
  readonly dropoffLat: number;
  readonly dropoffLng: number;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: string;
  readonly quote: Prisma.JsonValue;
  readonly courierId: string | null;
  readonly exception: string | null;
  readonly createdAt: Date;
  readonly version: number;
  readonly number: bigint | null;
  readonly attempt: number;
}

interface EventRow {
  readonly type: string;
  readonly status: string;
  readonly courierId: string | null;
  readonly vehicle: string | null;
  readonly temperatureCelsius: Prisma.Decimal | null;
  readonly proof: Prisma.JsonValue;
  readonly reason: string | null;
  readonly at: Date;
}

const SELECT_DELIVERY = {
  id: true,
  marketId: true,
  merchantId: true,
  externalReference: true,
  displayReference: true,
  serviceAreaCode: true,
  status: true,
  mode: true,
  windowStart: true,
  windowEnd: true,
  pickup: true,
  dropoff: true,
  pickupLat: true,
  pickupLng: true,
  dropoffLat: true,
  dropoffLng: true,
  weightGrams: true,
  volumeLitres: true,
  temperature: true,
  quote: true,
  courierId: true,
  exception: true,
  createdAt: true,
  version: true,
  number: true,
  attempt: true,
} as const;

/** A point on the delivery list: 4 decimals, about 11 m. */
const rounded = (value: number): number => Math.round(value * 1e4) / 1e4;

function readStop(stored: Prisma.JsonValue, lat: number, lng: number): Stop {
  const stop = stored as unknown as StoredStop;
  return { ...stop, point: geoPoint(lat, lng) };
}

function readEntry(row: EventRow): DeliveryHistoryEntry {
  return {
    type: row.type as DeliveryEventType,
    status: row.status as DeliveryStatus,
    at: toInstant(row.at),
    ...(row.courierId === null ? {} : { courierId: row.courierId }),
    ...(row.vehicle === null ? {} : { vehicle: row.vehicle as VehicleType }),
    ...(row.temperatureCelsius === null
      ? {}
      : { temperatureCelsius: row.temperatureCelsius.toNumber() }),
    ...(row.proof === null ? {} : { proof: row.proof as unknown as ProofOfDelivery }),
    ...(row.reason === null ? {} : { reason: row.reason }),
  };
}

function readDelivery(
  row: DeliveryRow,
  events: readonly EventRow[],
  market: MarketContext,
): DeliveryState {
  return {
    id: row.id as Id<'Delivery'>,
    marketId: market.marketId,
    merchantId: row.merchantId,
    externalReference: row.externalReference,
    ...(row.displayReference === null ? {} : { displayReference: row.displayReference }),
    serviceAreaCode: row.serviceAreaCode,
    pickup: readStop(row.pickup, row.pickupLat, row.pickupLng),
    dropoff: readStop(row.dropoff, row.dropoffLat, row.dropoffLng),
    parcel: {
      weightGrams: row.weightGrams,
      volumeLitres: row.volumeLitres,
      temperature: row.temperature as Temperature,
    },
    mode: row.mode as DeliveryMode,
    ...(row.windowStart !== null && row.windowEnd !== null
      ? { window: { start: toInstant(row.windowStart), end: toInstant(row.windowEnd) } }
      : {}),
    quote: readQuote(row.quote as unknown as StoredQuote),
    status: row.status as DeliveryStatus,
    ...(row.courierId === null ? {} : { courierId: row.courierId }),
    ...(row.exception === null ? {} : { exception: row.exception as DeliveryException }),
    history: events.map(readEntry),
    createdAt: toInstant(row.createdAt),
    version: row.version,
    attempt: row.attempt,
    ...(row.number === null ? {} : { number: Number(row.number) }),
  };
}

/** The search of the list as a `where`: every field narrows. */
function searchWhere(
  market: MarketContext,
  search: DeliverySearch,
): Prisma.DeliveryDeliveryWhereInput {
  const and: Prisma.DeliveryDeliveryWhereInput[] = [];
  const text = search.text;
  if (text !== undefined && text !== '') {
    // "#12" is the delivery number only; bare digits are also a phone end (3 or more) or text.
    const numberOnly = /^#([0-9]{1,18})$/.exec(text)?.[1];
    const compact = text.replace(/[\s()+-]/g, '');
    const digits = /^[0-9]{1,18}$/.test(compact) ? compact : undefined;
    if (numberOnly !== undefined) {
      and.push({ number: BigInt(numberOnly) });
    } else {
      and.push({
        OR: [
          { searchText: { contains: text } },
          ...(digits === undefined ? [] : [{ number: BigInt(digits) }]),
          ...(digits === undefined || digits.length < 3
            ? []
            : [{ dropoffPhoneDigits: { endsWith: digits } }]),
        ],
      });
    }
  }
  if (search.seller !== undefined && search.seller !== '') {
    and.push({ sellerName: { contains: search.seller } });
  }
  const booked = range(search.bookedFrom, search.bookedTo);
  if (booked !== undefined) and.push({ createdAt: booked });
  const window = range(search.windowFrom, search.windowTo);
  if (window !== undefined) and.push({ windowStart: window });
  return {
    marketId: market.marketId,
    tenantId: market.tenantId,
    ...(search.merchantId === undefined ? {} : { merchantId: search.merchantId }),
    ...(search.courierId === undefined ? {} : { courierId: search.courierId }),
    ...(and.length === 0 ? {} : { AND: and }),
  };
}

function range(
  from: Temporal.Instant | undefined,
  to: Temporal.Instant | undefined,
): { gte?: Date; lt?: Date } | undefined {
  if (from === undefined && to === undefined) return undefined;
  return {
    ...(from === undefined ? {} : { gte: toDate(from) }),
    ...(to === undefined ? {} : { lt: toDate(to) }),
  };
}

/** Whether the last step of the delivery is one that clears its exception flag. */
function clearsException(delivery: DeliveryState): boolean {
  const last = delivery.history[delivery.history.length - 1];
  return last?.type === 'courier_assigned' || last?.type === 'cancelled';
}

/**
 * {@link DeliveryRepository} on `delivery.deliveries` and `delivery.delivery_events`, through the
 * open unit's guarded client: every `where` and every row pins the unit's Market and tenant. A
 * delivery and its events are written by separate statements (the guard refuses nested writes).
 */
export class PrismaDeliveryRepository implements DeliveryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(market: MarketContext, id: Id<'Delivery'>) {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: SELECT_DELIVERY,
    });
    return row === null ? undefined : this.withHistory(market, row);
  }

  async stopsOf(market: MarketContext, ids: readonly Id<'Delivery'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).deliveryDelivery.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, id: { in: [...ids] } },
      select: {
        id: true,
        pickup: true,
        pickupLat: true,
        pickupLng: true,
        dropoff: true,
        dropoffLat: true,
        dropoffLng: true,
      },
      take: ids.length,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Delivery'>,
      pickup: readStop(row.pickup, row.pickupLat, row.pickupLng),
      dropoff: readStop(row.dropoff, row.dropoffLat, row.dropoffLng),
    }));
  }

  async findByExternalReference(
    market: MarketContext,
    merchantId: string,
    externalReference: string,
  ) {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        merchantId,
        externalReference,
      },
      select: SELECT_DELIVERY,
    });
    return row === null ? undefined : this.withHistory(market, row);
  }

  async insert(
    market: MarketContext,
    delivery: DeliveryState,
    checkoutFee?: bigint,
    recipientLanguage?: string,
    ready?: ReadyFacts,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    // One INSERT ... ON CONFLICT DO UPDATE ... RETURNING: the counter row stays locked until
    // the unit ends, so two bookings never share a number. A retried booking leaves a gap.
    const counter = await tx.deliveryNumberCounter.upsert({
      where: { marketId: market.marketId, marketId_tenantId: scope },
      create: { ...scope, lastNumber: 1n },
      update: { lastNumber: { increment: 1n } },
      select: { lastNumber: true },
    });
    const created = await tx.deliveryDelivery.createMany({
      data: [
        {
          ...scope,
          id: delivery.id,
          number: counter.lastNumber,
          attempt: delivery.attempt,
          merchantId: delivery.merchantId,
          externalReference: delivery.externalReference,
          displayReference: delivery.displayReference ?? null,
          serviceAreaCode: delivery.serviceAreaCode,
          status: delivery.status,
          mode: delivery.mode,
          windowStart: delivery.window ? toDate(delivery.window.start) : null,
          windowEnd: delivery.window ? toDate(delivery.window.end) : null,
          pickup: storedStop(delivery.pickup) as unknown as Prisma.InputJsonValue,
          dropoff: storedStop(delivery.dropoff) as unknown as Prisma.InputJsonValue,
          pickupLat: delivery.pickup.point.lat,
          pickupLng: delivery.pickup.point.lng,
          dropoffLat: delivery.dropoff.point.lat,
          dropoffLng: delivery.dropoff.point.lng,
          weightGrams: delivery.parcel.weightGrams,
          volumeLitres: delivery.parcel.volumeLitres,
          temperature: delivery.parcel.temperature,
          vehicle: delivery.quote.vehicle,
          distanceMetres: delivery.quote.distanceMetres,
          quote: storedQuote(delivery.quote) as unknown as Prisma.InputJsonValue,
          totalAmount: delivery.quote.total.amount,
          taxAmount: delivery.quote.tax.amount,
          currency: delivery.quote.total.currency,
          courierId: delivery.courierId ?? null,
          createdAt: toDate(delivery.createdAt),
          version: delivery.version,
          checkoutFeeAmount: checkoutFee ?? null,
          recipientLanguage: recipientLanguage ?? null,
          prepMinutes: ready?.prepMinutes ?? null,
          readyBy: ready?.readyBy == null ? null : toDate(ready.readyBy),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) return false;
    await this.appendHistory(market, delivery, 0);
    return true;
  }

  async recipientLanguageOf(market: MarketContext, id: Id<'Delivery'>): Promise<string | null> {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: { recipientLanguage: true },
    });
    return row?.recipientLanguage ?? null;
  }

  async checkoutFeeOf(market: MarketContext, id: Id<'Delivery'>): Promise<bigint | null> {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: { checkoutFeeAmount: true },
    });
    return row?.checkoutFeeAmount ?? null;
  }

  async list(market: MarketContext, filter: DeliveryListFilter): Promise<DeliverySummary[]> {
    const db = this.prisma.tx(market).deliveryDelivery;
    const { byFee } = filter;
    // By fee, the page after `before` starts past that row's fee and id (keyset on both).
    let cursor: Prisma.DeliveryDeliveryWhereInput = {};
    if (filter.before !== undefined && byFee !== undefined) {
      const last = await db.findFirst({
        where: { marketId: market.marketId, tenantId: market.tenantId, id: filter.before },
        select: { totalAmount: true },
      });
      if (last === null) return [];
      const past = byFee === 'high' ? 'lt' : 'gt';
      cursor = {
        OR: [
          { totalAmount: { [past]: last.totalAmount } },
          { totalAmount: last.totalAmount, id: { [past]: filter.before } },
        ],
      };
    } else if (filter.before !== undefined) {
      cursor = { id: filter.oldest === true ? { gt: filter.before } : { lt: filter.before } };
    }
    const search = searchWhere(market, filter);
    const rows = await db.findMany({
      where: {
        ...search,
        ...(filter.statuses === undefined ? {} : { status: { in: [...filter.statuses] } }),
        // Each condition with its own OR goes into the AND list, so none replaces another.
        AND: [
          ...(search.AND === undefined ? [] : [search.AND].flat()),
          ...(filter.attention === true
            ? [{ OR: [{ exception: { not: null } }, { status: { in: [...ATTENTION_STATUSES] } }] }]
            : []),
          cursor,
        ],
      },
      select: {
        id: true,
        merchantId: true,
        externalReference: true,
        serviceAreaCode: true,
        status: true,
        mode: true,
        windowStart: true,
        windowEnd: true,
        pickup: true,
        dropoff: true,
        pickupLat: true,
        pickupLng: true,
        dropoffLat: true,
        dropoffLng: true,
        temperature: true,
        vehicle: true,
        totalAmount: true,
        currency: true,
        courierId: true,
        exception: true,
        createdAt: true,
        number: true,
        attempt: true,
        events: {
          where: { type: 'delivered' },
          select: { at: true },
          take: 1,
        },
      },
      orderBy:
        byFee === undefined
          ? { id: filter.oldest === true ? 'asc' : 'desc' }
          : [
              { totalAmount: byFee === 'high' ? 'desc' : 'asc' },
              { id: byFee === 'high' ? 'desc' : 'asc' },
            ],
      take: filter.limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Delivery'>,
      merchantId: row.merchantId,
      externalReference: row.externalReference,
      serviceAreaCode: row.serviceAreaCode,
      status: row.status as DeliveryStatus,
      mode: row.mode as DeliveryMode,
      ...(row.windowStart !== null && row.windowEnd !== null
        ? { window: { start: toInstant(row.windowStart), end: toInstant(row.windowEnd) } }
        : {}),
      vehicle: row.vehicle as VehicleType,
      temperature: row.temperature as Temperature,
      pickupPostcode: (row.pickup as unknown as StoredStop).postcode,
      dropoffPostcode: (row.dropoff as unknown as StoredStop).postcode,
      pickupPoint: geoPoint(rounded(row.pickupLat), rounded(row.pickupLng)),
      dropoffPoint: geoPoint(rounded(row.dropoffLat), rounded(row.dropoffLng)),
      total: money(row.totalAmount, row.currency),
      ...(row.courierId === null ? {} : { courierId: row.courierId }),
      ...(row.exception === null ? {} : { exception: row.exception as DeliveryException }),
      createdAt: toInstant(row.createdAt),
      number: row.number === null ? null : Number(row.number),
      attempt: row.attempt,
      ...((row.dropoff as unknown as StoredStop).suburb === undefined
        ? {}
        : { dropoffSuburb: (row.dropoff as unknown as StoredStop).suburb }),
      sellerName: (row.pickup as unknown as StoredStop).contactName,
      ...(row.events[0] === undefined ? {} : { deliveredAt: toInstant(row.events[0].at) }),
    }));
  }

  async count(market: MarketContext, search: DeliverySearch): Promise<DeliveryCounts> {
    const tx = this.prisma.tx(market);
    const where = searchWhere(market, search);
    const [groups, attention] = await Promise.all([
      tx.deliveryDelivery.groupBy({ by: ['status'], where, _count: { _all: true } }),
      tx.deliveryDelivery.count({
        where: {
          ...where,
          OR: [{ exception: { not: null } }, { status: { in: [...ATTENTION_STATUSES] } }],
        },
      }),
    ]);
    const byStatus: Partial<Record<DeliveryStatus, number>> = {};
    for (const group of groups) byStatus[group.status as DeliveryStatus] = group._count._all;
    return { byStatus, attention };
  }

  async update(
    market: MarketContext,
    delivery: DeliveryState,
    fromVersion = delivery.version - 1,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const updated = await tx.deliveryDelivery.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: delivery.id,
        version: fromVersion,
      },
      data: {
        status: delivery.status,
        courierId: delivery.courierId ?? null,
        dropoff: storedStop(delivery.dropoff) as unknown as Prisma.InputJsonValue,
        attempt: delivery.attempt,
        // Only a step that clears the flag writes it: a flag raised since the read stays.
        ...(delivery.exception === undefined && clearsException(delivery)
          ? { exception: null }
          : {}),
        version: delivery.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('delivery', delivery.id);
    const stored = await tx.deliveryEvent.count({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId: delivery.id },
    });
    await this.appendHistory(market, delivery, stored);
  }

  async claimPinAttempt(
    market: MarketContext,
    id: Id<'Delivery'>,
    max: number,
  ): Promise<number | null> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, tenantId: market.tenantId, id };
    const claimed = await tx.deliveryDelivery.updateMany({
      where: { ...where, wrongPins: { lt: max } },
      data: { wrongPins: { increment: 1 } },
    });
    if (claimed.count === 0) return null;
    const row = await tx.deliveryDelivery.findFirst({ where, select: { wrongPins: true } });
    return row?.wrongPins ?? max;
  }

  async raiseException(
    market: MarketContext,
    id: Id<'Delivery'>,
    exception: DeliveryException,
    whileStatus: DeliveryStatus,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).deliveryDelivery.updateMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, id, status: whileStatus },
      data: { exception },
    });
    return updated.count === 1;
  }

  private async appendHistory(
    market: MarketContext,
    delivery: DeliveryState,
    stored: number,
  ): Promise<void> {
    const entries = delivery.history.slice(stored);
    if (entries.length === 0) return;
    await this.prisma.tx(market).deliveryEvent.createMany({
      data: entries.map((entry, index) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: delivery.id,
        sequence: stored + index + 1,
        type: entry.type,
        status: entry.status,
        courierId: entry.courierId ?? null,
        vehicle: entry.vehicle ?? null,
        temperatureCelsius: entry.temperatureCelsius ?? null,
        proof: entry.proof ?? undefined,
        reason: entry.reason ?? null,
        at: toDate(entry.at),
      })),
    });
  }

  private async withHistory(market: MarketContext, row: DeliveryRow): Promise<DeliveryState> {
    const events = await this.prisma.tx(market).deliveryEvent.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId: row.id },
      orderBy: { sequence: 'asc' },
      select: {
        type: true,
        status: true,
        courierId: true,
        vehicle: true,
        temperatureCelsius: true,
        proof: true,
        reason: true,
        at: true,
      },
    });
    return readDelivery(row, events, market);
  }
}

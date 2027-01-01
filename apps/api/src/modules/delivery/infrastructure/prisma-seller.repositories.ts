import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SellerProfileRepository,
  SellerReader,
  StoredSellerProfile,
} from '../application/seller-ports';
import type { DeliveryHistoryEntry } from '../domain/delivery';
import type { DeliveryEventType, DeliveryStatus } from '../domain/delivery-status';
import type { SellerBooking, SellerProfile } from '../domain/sellers';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const text = (json: unknown, key: string): string | null => {
  if (typeof json !== 'object' || json === null) return null;
  const value = (json as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
};

const SELECT_BOOKING = {
  id: true,
  number: true,
  externalReference: true,
  status: true,
  createdAt: true,
  pickup: true,
  prepMinutes: true,
  readyAt: true,
  pickupColdBreachAt: true,
  events: {
    select: { type: true, status: true, at: true },
    orderBy: { sequence: 'asc' },
  },
} as const;

interface BookingRow {
  readonly id: string;
  readonly number: bigint | null;
  readonly externalReference: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly pickup: unknown;
  readonly prepMinutes: number | null;
  readonly readyAt: Date | null;
  readonly pickupColdBreachAt: Date | null;
  readonly events: readonly { type: string; status: string; at: Date }[];
}

function bookingOf(row: BookingRow): SellerBooking {
  const history: DeliveryHistoryEntry[] = row.events.map((event) => ({
    type: event.type as DeliveryEventType,
    status: event.status as DeliveryStatus,
    at: toInstant(event.at),
  }));
  return {
    deliveryId: row.id,
    number: row.number === null ? null : Number(row.number),
    externalReference: row.externalReference,
    status: row.status as DeliveryStatus,
    createdAt: toInstant(row.createdAt),
    contactName: text(row.pickup, 'contactName') ?? '',
    pickupAddress: text(row.pickup, 'address') ?? '',
    pickupSuburb: text(row.pickup, 'suburb'),
    pickupPostcode: text(row.pickup, 'postcode') ?? '',
    history,
    prepMinutes: row.prepMinutes,
    readyAt: row.readyAt === null ? null : toInstant(row.readyAt),
    pickupColdBreach: row.pickupColdBreachAt !== null,
  };
}

/**
 * {@link SellerReader} over the delivery tables (Prisma, no raw SQL): the bookings of a window
 * with the steps of their history, for the sellers view. The pickup contact is the seller; the
 * generated `seller_key` column (trimmed, lower case) narrows a read to exactly one seller.
 */
export class PrismaSellerReader implements SellerReader {
  constructor(private readonly prisma: PrismaService) {}

  async bookedSince(
    market: MarketContext,
    since: Temporal.Instant,
    options: {
      readonly sellerKey?: string;
      readonly limit: number;
      readonly until?: Temporal.Instant;
      readonly merchantId?: string;
    },
  ) {
    const rows = await this.prisma.tx(market).deliveryDelivery.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        createdAt: {
          gte: toDate(since),
          ...(options.until === undefined ? {} : { lt: toDate(options.until) }),
        },
        ...(options.sellerKey === undefined ? {} : { sellerKey: options.sellerKey }),
        ...(options.merchantId === undefined ? {} : { merchantId: options.merchantId }),
      },
      select: SELECT_BOOKING,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: options.limit + 1,
    });
    return {
      bookings: rows.slice(0, options.limit).map(bookingOf),
      truncated: rows.length > options.limit,
    };
  }

  async latestBooking(market: MarketContext, sellerKey: string) {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, sellerKey },
      select: SELECT_BOOKING,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return row === null ? undefined : bookingOf(row);
  }
}

interface ProfileRow {
  readonly id: string;
  readonly hours: string | null;
  readonly handoverNotes: string | null;
  readonly updatedBy: string;
  readonly updatedAt: Date;
  readonly version: number;
}

function profileOf(row: ProfileRow): StoredSellerProfile {
  return {
    id: row.id as Id<'SellerProfile'>,
    hours: row.hours,
    handoverNotes: row.handoverNotes,
    updatedBy: row.updatedBy,
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  };
}

/** {@link SellerProfileRepository} on `delivery.seller_profiles`. */
export class PrismaSellerProfileRepository implements SellerProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, sellerKey: string) {
    const row = await this.prisma.tx(market).deliverySellerProfile.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, sellerKey },
    });
    return row === null ? undefined : profileOf(row);
  }

  async create(market: MarketContext, profile: StoredSellerProfile & { sellerKey: string }) {
    const created = await this.prisma.tx(market).deliverySellerProfile.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: profile.id,
          sellerKey: profile.sellerKey,
          hours: profile.hours,
          handoverNotes: profile.handoverNotes,
          updatedBy: profile.updatedBy,
          updatedAt: toDate(profile.updatedAt),
          version: 1,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async update(
    market: MarketContext,
    sellerKey: string,
    fromVersion: number,
    changes: Pick<SellerProfile, 'hours' | 'handoverNotes' | 'updatedAt' | 'updatedBy'>,
  ) {
    const updated = await this.prisma.tx(market).deliverySellerProfile.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerKey,
        version: fromVersion,
      },
      data: {
        hours: changes.hours,
        handoverNotes: changes.handoverNotes,
        updatedBy: changes.updatedBy,
        updatedAt: toDate(changes.updatedAt),
        version: fromVersion + 1,
      },
    });
    return updated.count === 1;
  }
}

import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DeliveryTerms,
  DeliveryTermsRepository,
  IdCheckRecord,
  IdImageRecord,
  StoredOrderPart,
} from '../application/ports';
import { IdImageSlotTaken } from '../application/ports';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { DeliveryKind } from '../domain/returns';
import type { DocumentType, RefusalReason, VerificationMethod } from '../domain/verification';

/** Statuses after which a part of an order is no longer open. */
const FINAL = ['DELIVERED', 'RETURNED', 'CANCELLED'];

const instant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const date = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

interface TermsRow {
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly kind: string;
  readonly returnType: string | null;
  readonly rmaReference: string | null;
  readonly originalDeliveryId: string | null;
  readonly returnFee: bigint | null;
  readonly orderReference: string | null;
  readonly categories: string[];
  readonly idRequired: boolean;
  readonly minimumAge: number | null;
  readonly createdAt: Date;
}

function termsOf(row: TermsRow): DeliveryTerms {
  return {
    deliveryId: row.deliveryId as Id<'Delivery'>,
    merchantId: row.merchantId,
    kind: row.kind as DeliveryKind,
    ...(row.returnType === null
      ? {}
      : {
          return: {
            type: row.returnType,
            fee: Number(row.returnFee ?? 0n),
            ...(row.rmaReference === null ? {} : { rmaReference: row.rmaReference }),
            ...(row.originalDeliveryId === null
              ? {}
              : { originalDeliveryId: row.originalDeliveryId as Id<'Delivery'> }),
          },
        }),
    ...(row.orderReference === null ? {} : { orderReference: row.orderReference }),
    categories: row.categories,
    ...(row.idRequired
      ? {
          verification: {
            categories: row.categories,
            idRequired: true,
            minimumAge: row.minimumAge,
          },
        }
      : {}),
    createdAt: instant(row.createdAt),
  };
}

interface ImageRow {
  readonly id: string;
  readonly deliveryId: string;
  readonly courierId: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
  readonly slot: number;
  readonly createdAt: Date;
  readonly purgeAfter: Date;
  readonly purgedAt: Date | null;
}

function imageOf(row: ImageRow): IdImageRecord {
  return {
    id: row.id as Id<'IdImage'>,
    deliveryId: row.deliveryId as Id<'Delivery'>,
    courierId: row.courierId,
    mediaType: row.mediaType as IdImageRecord['mediaType'],
    sizeBytes: row.sizeBytes,
    slot: row.slot,
    createdAt: instant(row.createdAt),
    purgeAfter: instant(row.purgeAfter),
    ...(row.purgedAt === null ? {} : { purgedAt: instant(row.purgedAt) }),
  };
}

/**
 * {@link DeliveryTermsRepository} on `delivery.delivery_terms`, `delivery.id_checks` and
 * `delivery.id_images` (package 102), through the open unit's guarded client.
 */
export class PrismaDeliveryTermsRepository implements DeliveryTermsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, terms: DeliveryTerms): Promise<void> {
    await this.prisma.tx(market).deliveryTerms.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: terms.deliveryId,
        merchantId: terms.merchantId,
        kind: terms.kind,
        returnType: terms.return?.type ?? null,
        rmaReference: terms.return?.rmaReference ?? null,
        originalDeliveryId: terms.return?.originalDeliveryId ?? null,
        returnFee: terms.return === undefined ? null : BigInt(terms.return.fee),
        orderReference: terms.orderReference ?? null,
        categories: [...terms.categories],
        idRequired: terms.verification?.idRequired ?? false,
        minimumAge: terms.verification?.minimumAge ?? null,
        createdAt: date(terms.createdAt),
      },
    });
  }

  async find(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryTerms | undefined> {
    const row = await this.prisma.tx(market).deliveryTerms.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
    return row === null ? undefined : termsOf(row);
  }

  async orderParts(
    market: MarketContext,
    merchantId: string,
    orderReference: string,
  ): Promise<StoredOrderPart[]> {
    const rows = await this.prisma.tx(market).deliveryTerms.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        merchantId,
        orderReference,
        delivery: { status: { notIn: FINAL } },
      },
      orderBy: [{ createdAt: 'asc' }, { deliveryId: 'asc' }],
      take: 20,
      select: {
        deliveryId: true,
        delivery: {
          select: {
            dropoffLat: true,
            dropoffLng: true,
            mode: true,
            status: true,
            number: true,
            courierId: true,
          },
        },
      },
    });
    return rows.map((row) => ({
      deliveryId: row.deliveryId as Id<'Delivery'>,
      dropoff: { lat: row.delivery.dropoffLat, lng: row.delivery.dropoffLng },
      mode: row.delivery.mode as StoredOrderPart['mode'],
      status: row.delivery.status as DeliveryStatus,
      ...(row.delivery.number === null ? {} : { number: Number(row.delivery.number) }),
      ...(row.delivery.courierId === null ? {} : { courierId: row.delivery.courierId }),
    }));
  }

  async returnsOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<Id<'Delivery'>[]> {
    const rows = await this.prisma.tx(market).deliveryTerms.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        originalDeliveryId: deliveryId,
      },
      orderBy: [{ createdAt: 'asc' }, { deliveryId: 'asc' }],
      take: 20,
      select: { deliveryId: true },
    });
    return rows.map((row) => row.deliveryId as Id<'Delivery'>);
  }

  async insertCheck(market: MarketContext, check: IdCheckRecord): Promise<void> {
    await this.prisma.tx(market).deliveryIdCheck.create({
      data: {
        id: check.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: check.deliveryId,
        attempt: check.attempt,
        courierId: check.courierId,
        outcome: check.outcome,
        method: check.method,
        documentType: check.documentType,
        ageConfirmed: check.ageConfirmed,
        documentLast4: check.documentLast4,
        documentExpiry:
          check.documentExpiry === null ? null : new Date(`${check.documentExpiry}T00:00:00Z`),
        refusalReason: check.refusalReason,
        imageId: check.imageId,
        at: date(check.at),
      },
    });
  }

  async checksOf(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    attempt?: number,
  ): Promise<IdCheckRecord[]> {
    const rows = await this.prisma.tx(market).deliveryIdCheck.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        ...(attempt === undefined ? {} : { attempt }),
      },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id as Id<'IdCheck'>,
      deliveryId: row.deliveryId as Id<'Delivery'>,
      attempt: row.attempt,
      courierId: row.courierId,
      outcome: row.outcome as IdCheckRecord['outcome'],
      method: row.method as VerificationMethod,
      documentType: row.documentType as DocumentType | null,
      ageConfirmed: row.ageConfirmed,
      documentLast4: row.documentLast4,
      documentExpiry: row.documentExpiry?.toISOString().slice(0, 10) ?? null,
      refusalReason: row.refusalReason as RefusalReason | null,
      imageId: row.imageId as Id<'IdImage'> | null,
      at: instant(row.at),
    }));
  }

  async insertImage(market: MarketContext, image: IdImageRecord): Promise<void> {
    try {
      await this.insertImageRow(market, image);
    } catch (error) {
      if (isUniqueViolation(error)) throw new IdImageSlotTaken();
      throw error;
    }
  }

  private async insertImageRow(market: MarketContext, image: IdImageRecord): Promise<void> {
    await this.prisma.tx(market).deliveryIdImage.create({
      data: {
        id: image.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: image.deliveryId,
        courierId: image.courierId,
        mediaType: image.mediaType,
        sizeBytes: image.sizeBytes,
        slot: image.slot,
        createdAt: date(image.createdAt),
        purgeAfter: date(image.purgeAfter),
      },
    });
  }

  countImages(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<number> {
    return this.prisma.tx(market).deliveryIdImage.count({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
  }

  async findImage(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    imageId: Id<'IdImage'>,
  ): Promise<IdImageRecord | undefined> {
    const row = await this.prisma.tx(market).deliveryIdImage.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId, id: imageId },
    });
    return row === null ? undefined : imageOf(row);
  }

  async imagesDue(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<IdImageRecord[]> {
    const rows = await this.prisma.tx(market).deliveryIdImage.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        purgedAt: null,
        purgeAfter: { lt: date(now) },
      },
      orderBy: [{ purgeAfter: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(imageOf);
  }

  async clearDocumentDetails(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).deliveryIdCheck.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        at: { lt: date(before) },
        OR: [{ documentLast4: { not: null } }, { documentExpiry: { not: null } }],
      },
      data: { documentLast4: null, documentExpiry: null },
    });
    return count;
  }

  async markPurged(
    market: MarketContext,
    imageId: Id<'IdImage'>,
    at: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).deliveryIdImage.updateMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, id: imageId, purgedAt: null },
      data: { purgedAt: date(at) },
    });
  }
}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ProofPhoto, ProofPhotoRepository } from '../application/ports';

/** {@link ProofPhotoRepository} on `delivery.proof_photos`, through the open unit's guarded client. */
export class PrismaProofPhotoRepository implements ProofPhotoRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, photo: ProofPhoto): Promise<void> {
    await this.prisma.tx(market).deliveryProofPhoto.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: photo.id,
          deliveryId: photo.deliveryId,
          courierId: photo.courierId,
          mediaType: photo.mediaType,
          sizeBytes: photo.sizeBytes,
          storageKey: photo.storageKey,
          createdAt: new Date(photo.createdAt.epochMilliseconds),
        },
      ],
    });
  }

  async listFor(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<ProofPhoto[]> {
    const rows = await this.prisma.tx(market).deliveryProofPhoto.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    return rows.map(photoOf);
  }

  async findFor(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    photoId: Id<'ProofPhoto'>,
  ): Promise<ProofPhoto | undefined> {
    const row = await this.prisma.tx(market).deliveryProofPhoto.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId, id: photoId },
    });
    return row === null ? undefined : photoOf(row);
  }

  countFor(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<number> {
    return this.prisma.tx(market).deliveryProofPhoto.count({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
  }

  async belongsTo(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    photoId: Id<'ProofPhoto'>,
  ): Promise<boolean> {
    const found = await this.prisma.tx(market).deliveryProofPhoto.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        courierId,
        id: photoId,
      },
    });
    return found === 1;
  }
}

function photoOf(row: {
  readonly id: string;
  readonly deliveryId: string;
  readonly courierId: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
  readonly storageKey: string;
  readonly createdAt: Date;
}): ProofPhoto {
  return {
    id: row.id as Id<'ProofPhoto'>,
    deliveryId: row.deliveryId as Id<'Delivery'>,
    courierId: row.courierId,
    mediaType: row.mediaType as ProofPhoto['mediaType'],
    sizeBytes: row.sizeBytes,
    storageKey: row.storageKey,
    createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
  };
}

import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryActivityEntry, DeliveryActivityRepository } from '../application/ports';
import type { ActivityKind } from '../domain/admin-operations';

/** {@link DeliveryActivityRepository} on `delivery.activity`, through the open unit's guarded client. */
export class PrismaDeliveryActivityRepository implements DeliveryActivityRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, entry: DeliveryActivityEntry): Promise<boolean> {
    const created = await this.prisma.tx(market).deliveryActivity.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: entry.id,
          deliveryId: entry.deliveryId,
          authorAccountId: entry.authorAccountId,
          kind: entry.kind,
          body: entry.body ?? null,
          createdAt: new Date(entry.createdAt.epochMilliseconds),
        },
      ],
      // The partial unique index on one credit request per delivery answers a race with no row.
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async listFor(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    limit: number,
  ): Promise<DeliveryActivityEntry[]> {
    const rows = await this.prisma.tx(market).deliveryActivity.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'DeliveryActivity'>,
      deliveryId: row.deliveryId as Id<'Delivery'>,
      authorAccountId: row.authorAccountId,
      kind: row.kind as ActivityKind,
      ...(row.body === null ? {} : { body: row.body }),
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
    }));
  }
}

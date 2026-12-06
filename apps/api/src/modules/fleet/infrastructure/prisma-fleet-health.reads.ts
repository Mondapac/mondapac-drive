import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { FleetHealthReads } from '../application/ports';

/** {@link FleetHealthReads} on `fleet.couriers` and `fleet.courier_jobs`: ids, times, counts. */
export class PrismaFleetHealthReads implements FleetHealthReads {
  constructor(private readonly prisma: PrismaService) {}

  async couriersOnShift(market: MarketContext) {
    const groups = await this.prisma.tx(market).fleetCourier.groupBy({
      by: ['shift'],
      where: { marketId: market.marketId, tenantId: market.tenantId, shift: { not: 'offline' } },
      _count: { _all: true },
    });
    return Object.fromEntries(groups.map((group) => [group.shift, group._count._all]));
  }

  async openJobsAssignedBefore(market: MarketContext, before: Temporal.Instant, limit: number) {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      ended: false,
      assignedAt: { lt: new Date(before.epochMilliseconds) },
    };
    const [total, rows] = await Promise.all([
      tx.fleetCourierJob.count({ where }),
      tx.fleetCourierJob.findMany({
        where,
        orderBy: { assignedAt: 'asc' },
        take: limit,
        select: { deliveryId: true, assignedAt: true },
      }),
    ]);
    return {
      total,
      oldest: rows.flatMap((row) =>
        row.assignedAt === null
          ? []
          : [
              {
                deliveryId: row.deliveryId as Id<'Delivery'>,
                assignedAt: Temporal.Instant.fromEpochMilliseconds(row.assignedAt.getTime()),
              },
            ],
      ),
    };
  }
}

import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DispatchHealthReads } from '../application/ports';

/** {@link DispatchHealthReads} on `dispatch.offers` and `dispatch.jobs`: statuses and times. */
export class PrismaDispatchHealthReads implements DispatchHealthReads {
  constructor(private readonly prisma: PrismaService) {}

  async offersSentSince(market: MarketContext, since: Temporal.Instant) {
    const groups = await this.prisma.tx(market).dispatchOffer.groupBy({
      by: ['status'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sentAt: { gte: new Date(since.epochMilliseconds) },
      },
      _count: { _all: true },
    });
    return Object.fromEntries(groups.map((group) => [group.status, group._count._all]));
  }

  async assignedSince(market: MarketContext, since: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).dispatchJob.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        assignedAt: { gte: new Date(since.epochMilliseconds) },
      },
      orderBy: { assignedAt: 'desc' },
      take: limit,
      select: { createdAt: true, opensAt: true, assignedAt: true },
    });
    return rows.flatMap((row) =>
      row.assignedAt === null
        ? []
        : [
            {
              readyAt: Temporal.Instant.fromEpochMilliseconds(
                Math.max(row.createdAt.getTime(), row.opensAt.getTime()),
              ),
              assignedAt: Temporal.Instant.fromEpochMilliseconds(row.assignedAt.getTime()),
            },
          ],
    );
  }

  async jobsByStatus(market: MarketContext, statuses: readonly string[]) {
    const groups = await this.prisma.tx(market).dispatchJob.groupBy({
      by: ['status'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: { in: [...statuses] },
      },
      _count: { _all: true },
    });
    return Object.fromEntries(groups.map((group) => [group.status, group._count._all]));
  }
}

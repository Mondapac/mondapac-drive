import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PerformanceReads } from '../application/ports';
import type { PerformanceCounts } from '../domain/performance';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link PerformanceReads} on the read model's tables: counts and means computed by the database
 * (`count` and `avg` aggregates over indexed ranges), never by reading rows into memory. Ids,
 * times and counts only. Runs inside the caller's read-only unit.
 */
export class PrismaPerformanceReads implements PerformanceReads {
  constructor(private readonly prisma: PrismaService) {}

  async figures(
    market: MarketContext,
    accountId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<PerformanceCounts> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const window = { gte: toDate(from), lt: toDate(to) };
    const deliveries = { ...scope, courierAccountId: accountId };
    const offers = { ...scope, courierAccountId: accountId };
    const [
      sent,
      accepted,
      declined,
      expired,
      delivered,
      failed,
      withPromise,
      onTime,
      pickup,
      drop,
    ] = await Promise.all([
      tx.fleetOfferActivity.count({ where: { ...offers, sentAt: window } }),
      tx.fleetOfferActivity.count({ where: { ...offers, outcome: 'accepted', outcomeAt: window } }),
      tx.fleetOfferActivity.count({ where: { ...offers, outcome: 'declined', outcomeAt: window } }),
      tx.fleetOfferActivity.count({ where: { ...offers, outcome: 'expired', outcomeAt: window } }),
      tx.fleetDeliveryActivity.count({ where: { ...deliveries, deliveredAt: window } }),
      tx.fleetDeliveryActivity.count({ where: { ...deliveries, failedAt: window } }),
      tx.fleetDeliveryActivity.count({
        where: { ...deliveries, deliveredAt: window, onTime: { not: null } },
      }),
      tx.fleetDeliveryActivity.count({
        where: { ...deliveries, deliveredAt: window, onTime: true },
      }),
      tx.fleetDeliveryActivity.aggregate({
        where: { ...deliveries, pickedUpAt: window, pickupSeconds: { not: null } },
        _avg: { pickupSeconds: true },
      }),
      tx.fleetDeliveryActivity.aggregate({
        where: { ...deliveries, deliveredAt: window, dropSeconds: { not: null } },
        _avg: { dropSeconds: true },
      }),
    ]);
    return {
      offers: { sent, accepted, declined, expired },
      delivered,
      failed,
      withPromise,
      onTime,
      avgPickupSeconds: pickup._avg.pickupSeconds,
      avgDropSeconds: drop._avg.dropSeconds,
    };
  }

  async demandHours(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    const rows = await this.prisma.tx(market).fleetDemandHour.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        hourStart: { gte: toDate(from), lt: toDate(to) },
      },
      orderBy: { hourStart: 'asc' },
      select: { hourStart: true, bookings: true },
    });
    return rows.map((row) => ({
      hourStart: Temporal.Instant.fromEpochMilliseconds(row.hourStart.getTime()),
      bookings: row.bookings,
    }));
  }
}

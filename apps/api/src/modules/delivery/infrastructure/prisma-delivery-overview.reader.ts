import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryOverviewReader, LiveDeliveryCounts } from '../application/overview-ports';
import { ATTENTION_STATUSES } from '../domain/delivery';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { OverviewDelivery } from '../domain/overview';
import type { DeliveryMode } from '../domain/schedule';

/** The most bookings one dashboard read loads; a pilot Market books far fewer in 67 days. */
export const OVERVIEW_ROW_CAP = 50_000;

const STEP_TYPES = ['dispatch_opened', 'picked_up', 'delivered', 'delivery_failed', 'cancelled'];
const FINAL: readonly DeliveryStatus[] = ['DELIVERED', 'RETURNED', 'CANCELLED'];
const ON_DELIVERY: readonly DeliveryStatus[] = ['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF'];

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const text = (json: unknown, key: string): string | null => {
  if (typeof json !== 'object' || json === null) return null;
  const value = (json as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
};

/** {@link DeliveryOverviewReader} over the delivery tables (Prisma, no raw SQL). */
export class PrismaDeliveryOverviewReader implements DeliveryOverviewReader {
  constructor(private readonly prisma: PrismaService) {}

  async bookedSince(market: MarketContext, since: Temporal.Instant): Promise<OverviewDelivery[]> {
    const rows = await this.prisma.tx(market).deliveryDelivery.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        createdAt: { gte: toDate(since) },
      },
      select: {
        createdAt: true,
        mode: true,
        windowEnd: true,
        status: true,
        serviceAreaCode: true,
        pickup: true,
        dropoff: true,
        exception: true,
        totalAmount: true,
        events: {
          where: { type: { in: STEP_TYPES } },
          select: { type: true, at: true },
          orderBy: { sequence: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: OVERVIEW_ROW_CAP,
    });
    return rows.map((row) => {
      // The last time of each step: a re-opened dispatch counts from its last opening.
      const at = (type: string) => {
        const found = row.events.filter((event) => event.type === type).at(-1);
        return found === undefined ? null : toInstant(found.at);
      };
      return {
        createdAt: toInstant(row.createdAt),
        mode: row.mode as DeliveryMode,
        windowEnd: row.windowEnd === null ? null : toInstant(row.windowEnd),
        status: row.status as DeliveryStatus,
        serviceAreaCode: row.serviceAreaCode,
        sellerName: text(row.pickup, 'contactName') ?? '',
        dropoffSuburb: text(row.dropoff, 'suburb'),
        coldBreach: row.exception === 'cold-chain-breach',
        totalMinor: Number(row.totalAmount),
        dispatchOpenedAt: at('dispatch_opened'),
        pickedUpAt: at('picked_up'),
        deliveredAt: at('delivered'),
        failedAt: at('delivery_failed'),
        cancelledAt: at('cancelled'),
      };
    });
  }

  async liveCounts(market: MarketContext): Promise<LiveDeliveryCounts> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const [groups, attention, couriers] = await Promise.all([
      tx.deliveryDelivery.groupBy({
        by: ['status'],
        where: { ...scope, status: { notIn: [...FINAL] } },
        _count: { _all: true },
      }),
      tx.deliveryDelivery.count({
        where: {
          ...scope,
          OR: [{ exception: { not: null } }, { status: { in: [...ATTENTION_STATUSES] } }],
          status: { notIn: [...FINAL] },
        },
      }),
      tx.deliveryDelivery.groupBy({
        by: ['courierId'],
        where: { ...scope, status: { in: [...ON_DELIVERY] }, courierId: { not: null } },
      }),
    ]);
    const byStatus: Partial<Record<DeliveryStatus, number>> = {};
    for (const group of groups) byStatus[group.status as DeliveryStatus] = group._count._all;
    return { byStatus, attention, couriersOnDelivery: couriers.length };
  }
}

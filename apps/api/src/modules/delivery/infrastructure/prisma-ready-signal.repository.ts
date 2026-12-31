import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ReadyRecord, ReadySignalRepository } from '../application/ready-ports';
import type { DeliveryStatus } from '../domain/delivery-status';
import type { DeliveryMode } from '../domain/schedule';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link ReadySignalRepository} on `delivery.deliveries` (package 101): the prep minutes and
 * the ready time are written at insert; the ready signal and the pickup cold-chain breach are
 * written once each, by a conditional update, without a new version.
 */
export class PrismaReadySignalRepository implements ReadySignalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, id: Id<'Delivery'>): Promise<ReadyRecord | undefined> {
    const row = await this.prisma.tx(market).deliveryDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: {
        merchantId: true,
        status: true,
        mode: true,
        prepMinutes: true,
        readyBy: true,
        readyAt: true,
      },
    });
    if (row === null) return undefined;
    return {
      merchantId: row.merchantId,
      status: row.status as DeliveryStatus,
      mode: row.mode as DeliveryMode,
      prepMinutes: row.prepMinutes,
      readyBy: toInstant(row.readyBy),
      readyAt: toInstant(row.readyAt),
    };
  }

  async markReady(
    market: MarketContext,
    id: Id<'Delivery'>,
    at: Temporal.Instant,
    whileStatuses: readonly DeliveryStatus[],
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).deliveryDelivery.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id,
        readyAt: null,
        status: { in: [...whileStatuses] },
      },
      data: { readyAt: toDate(at) },
    });
    return updated.count === 1;
  }

  async recordPickupColdBreach(
    market: MarketContext,
    id: Id<'Delivery'>,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).deliveryDelivery.updateMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, id, pickupColdBreachAt: null },
      data: { pickupColdBreachAt: toDate(at) },
    });
    return updated.count === 1;
  }
}

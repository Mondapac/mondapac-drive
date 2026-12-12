import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CourierMessageRepository } from '../application/ports';
import type { CourierMessage } from '../domain/courier-message';

/** {@link CourierMessageRepository} on `fleet.courier_messages`, through the open unit's client. */
export class PrismaCourierMessageRepository implements CourierMessageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, message: CourierMessage) {
    await this.prisma.tx(market).fleetCourierMessage.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: message.id,
          courierId: message.courierId,
          text: message.text,
          sentBy: message.sentBy,
          sentAt: new Date(message.sentAt.epochMilliseconds),
        },
      ],
    });
  }

  async latestOf(market: MarketContext, courierId: Id<'Courier'>, limit: number) {
    const rows = await this.prisma.tx(market).fleetCourierMessage.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { id: true, courierId: true, text: true, sentBy: true, sentAt: true },
    });
    return rows.map((row): CourierMessage => ({
      id: row.id as Id<'CourierMessage'>,
      courierId: row.courierId as Id<'Courier'>,
      text: row.text,
      sentBy: row.sentBy,
      sentAt: Temporal.Instant.fromEpochMilliseconds(row.sentAt.getTime()),
    }));
  }
}

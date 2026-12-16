import type { MarketContext, Temporal } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  RankingFacts,
  RankingReads,
} from '../application/use-cases/courier-ranking-facts.use-case';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link RankingReads} on the activity read model: three grouped counts (`groupBy` over indexed
 * ranges), never rows read into memory. Ids and counts only.
 */
export class PrismaRankingReads implements RankingReads {
  constructor(private readonly prisma: PrismaService) {}

  async facts(
    market: MarketContext,
    accountIds: readonly string[],
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    today: Temporal.Instant,
  ): Promise<ReadonlyMap<string, RankingFacts>> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const ids = [...accountIds];
    const range = { gte: toDate(window.from), lt: toDate(window.to) };
    const [offers, promised, delivered] = await Promise.all([
      tx.fleetOfferActivity.groupBy({
        by: ['courierAccountId', 'outcome'],
        where: { ...scope, courierAccountId: { in: ids }, outcomeAt: range },
        _count: { _all: true },
      }),
      tx.fleetDeliveryActivity.groupBy({
        by: ['courierAccountId', 'onTime'],
        where: {
          ...scope,
          courierAccountId: { in: ids },
          deliveredAt: range,
          onTime: { not: null },
        },
        _count: { _all: true },
      }),
      tx.fleetDeliveryActivity.groupBy({
        by: ['courierAccountId'],
        where: { ...scope, courierAccountId: { in: ids }, deliveredAt: { gte: toDate(today) } },
        _count: { _all: true },
      }),
    ]);
    const tally = new Map<
      string,
      { accepted: number; answered: number; onTime: number; promised: number; today: number }
    >();
    const of = (id: string) => {
      const known = tally.get(id);
      if (known !== undefined) return known;
      const fresh = { accepted: 0, answered: 0, onTime: 0, promised: 0, today: 0 };
      tally.set(id, fresh);
      return fresh;
    };
    for (const row of offers) {
      const counts = of(row.courierAccountId);
      if (row.outcome === 'accepted' || row.outcome === 'declined' || row.outcome === 'expired') {
        counts.answered += row._count._all;
        if (row.outcome === 'accepted') counts.accepted += row._count._all;
      }
    }
    for (const row of promised) {
      if (row.courierAccountId === null) continue;
      const counts = of(row.courierAccountId);
      counts.promised += row._count._all;
      if (row.onTime === true) counts.onTime += row._count._all;
    }
    for (const row of delivered) {
      if (row.courierAccountId === null) continue;
      of(row.courierAccountId).today += row._count._all;
    }
    const result = new Map<string, RankingFacts>();
    for (const [id, counts] of tally) {
      result.set(id, {
        acceptanceRate: counts.answered === 0 ? null : counts.accepted / counts.answered,
        onTimeRate: counts.promised === 0 ? null : counts.onTime / counts.promised,
        deliveredToday: counts.today,
      });
    }
    return result;
  }
}

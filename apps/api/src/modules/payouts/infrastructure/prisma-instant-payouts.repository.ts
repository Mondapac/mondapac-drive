import { money, Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { InstantPayoutRepository } from '../application/ports';
import type { InstantPayout, InstantPayoutStatus, InstantUsage } from '../domain/instant-payout';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECT = {
  id: true,
  courierId: true,
  key: true,
  sequence: true,
  grossAmount: true,
  feeAmount: true,
  netAmount: true,
  netTaxAmount: true,
  currency: true,
  destination: true,
  status: true,
  transferId: true,
  providerPayoutId: true,
  attempts: true,
  lastErrorCode: true,
  requestedAt: true,
  updatedAt: true,
  version: true,
} as const;

interface Row {
  readonly id: string;
  readonly courierId: string;
  readonly key: string;
  readonly sequence: number;
  readonly grossAmount: bigint;
  readonly feeAmount: bigint;
  readonly netAmount: bigint;
  readonly netTaxAmount: bigint;
  readonly currency: string;
  readonly destination: string;
  readonly status: string;
  readonly transferId: string | null;
  readonly providerPayoutId: string | null;
  readonly attempts: number;
  readonly lastErrorCode: string | null;
  readonly requestedAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

function read(row: Row): InstantPayout {
  return Object.freeze({
    id: row.id as Id<'InstantPayout'>,
    courierId: row.courierId,
    key: row.key,
    sequence: row.sequence,
    gross: money(row.grossAmount, row.currency),
    fee: money(row.feeAmount, row.currency),
    net: money(row.netAmount, row.currency),
    netTax: money(row.netTaxAmount, row.currency),
    destination: row.destination,
    status: row.status as InstantPayoutStatus,
    ...(row.transferId === null ? {} : { transferId: row.transferId }),
    ...(row.providerPayoutId === null ? {} : { providerPayoutId: row.providerPayoutId }),
    attempts: row.attempts,
    ...(row.lastErrorCode === null ? {} : { lastErrorCode: row.lastErrorCode }),
    requestedAt: toInstant(row.requestedAt),
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  });
}

/**
 * {@link InstantPayoutRepository} on `payouts.instant_payouts`, through the open unit's guarded
 * client. A cash-out is inserted once (`ON CONFLICT DO NOTHING` on its id, its key and its
 * sequence) and afterwards only its transfer and payout state change, version by version.
 */
export class PrismaInstantPayoutRepository implements InstantPayoutRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, payout: InstantPayout): Promise<boolean> {
    const created = await this.prisma.tx(market).payoutsInstantPayout.createMany({
      data: [
        {
          id: payout.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          courierId: payout.courierId,
          key: payout.key,
          sequence: payout.sequence,
          grossAmount: payout.gross.amount,
          feeAmount: payout.fee.amount,
          netAmount: payout.net.amount,
          netTaxAmount: payout.netTax.amount,
          currency: payout.gross.currency,
          destination: payout.destination,
          status: payout.status,
          transferId: payout.transferId ?? null,
          providerPayoutId: payout.providerPayoutId ?? null,
          attempts: payout.attempts,
          lastErrorCode: payout.lastErrorCode ?? null,
          requestedAt: toDate(payout.requestedAt),
          updatedAt: toDate(payout.updatedAt),
          version: payout.version,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async find(market: MarketContext, id: Id<'InstantPayout'>) {
    const row = await this.prisma.tx(market).payoutsInstantPayout.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: SELECT,
    });
    return row === null ? undefined : read(row);
  }

  async findByKey(market: MarketContext, courierId: string, key: string) {
    const row = await this.prisma.tx(market).payoutsInstantPayout.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId, key },
      select: SELECT,
    });
    return row === null ? undefined : read(row);
  }

  async lastSequence(market: MarketContext, courierId: string): Promise<number> {
    const found = await this.prisma.tx(market).payoutsInstantPayout.aggregate({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId },
      _max: { sequence: true },
    });
    return found._max.sequence ?? 0;
  }

  async usageSince(
    market: MarketContext,
    courierId: string,
    since: Temporal.Instant,
    currency: string,
  ): Promise<InstantUsage> {
    // A failed cash-out gave its money back and does not count against today's limits.
    const found = await this.prisma.tx(market).payoutsInstantPayout.aggregate({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        currency,
        requestedAt: { gte: toDate(since) },
        status: { not: 'failed' },
      },
      _count: { _all: true },
      _sum: { grossAmount: true },
    });
    return { count: found._count._all, gross: money(found._sum.grossAmount ?? 0n, currency) };
  }

  async recent(market: MarketContext, courierId: string, limit: number) {
    const rows = await this.prisma.tx(market).payoutsInstantPayout.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: SELECT,
    });
    return rows.map(read);
  }

  async unsent(market: MarketContext, updatedBefore: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).payoutsInstantPayout.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: { in: ['requested', 'transferred'] },
        updatedAt: { lt: toDate(updatedBefore) },
      },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: SELECT,
    });
    return rows.map(read);
  }

  async update(market: MarketContext, payout: InstantPayout): Promise<void> {
    const updated = await this.prisma.tx(market).payoutsInstantPayout.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: payout.id,
        version: payout.version - 1,
      },
      data: {
        status: payout.status,
        transferId: payout.transferId ?? null,
        providerPayoutId: payout.providerPayoutId ?? null,
        attempts: payout.attempts,
        lastErrorCode: payout.lastErrorCode ?? null,
        updatedAt: toDate(payout.updatedAt),
        version: payout.version,
      },
    });
    if (updated.count !== 1) throw new StaleAggregateError('instant-payout', payout.id);
  }
}

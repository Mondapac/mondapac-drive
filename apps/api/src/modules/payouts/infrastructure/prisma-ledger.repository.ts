import {
  addMoney,
  money,
  Temporal,
  type Money,
  type Id,
  type MarketContext,
} from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AssignmentBoostRecord,
  CourierDeliveryRecord,
  LedgerRepository,
  StatementDelivery,
} from '../application/ports';
import type { Engagement } from '../domain/payee';
import type { VehicleType } from '../domain/payout-settings';
import { boostForDelivery, type PayBoost } from '../domain/earnings';
import type {
  AdjustmentReason,
  Balance,
  LedgerEntry,
  LedgerEntryKind,
  ReversalReason,
} from '../domain/ledger';
import type { CourierBalance } from '../domain/payout-run';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** How many of a delivery's latest assignments `boostOf` reads (the first decides). */
const LATEST_ASSIGNMENTS_READ = 5;

interface EntryRow {
  readonly id: string;
  readonly courierId: string;
  readonly kind: string;
  readonly amount: bigint;
  readonly taxAmount: bigint;
  readonly currency: string;
  readonly reference: string;
  readonly deliveryId: string | null;
  readonly payoutLineId: string | null;
  readonly reversesEntryId: string | null;
  readonly reason: string | null;
  readonly occurredAt: Date;
  readonly recordedAt: Date;
}

const SELECT_ENTRY = {
  id: true,
  courierId: true,
  kind: true,
  amount: true,
  taxAmount: true,
  currency: true,
  reference: true,
  deliveryId: true,
  payoutLineId: true,
  reversesEntryId: true,
  reason: true,
  occurredAt: true,
  recordedAt: true,
} as const;

function readEntry(row: EntryRow): LedgerEntry {
  return Object.freeze({
    id: row.id as Id<'LedgerEntry'>,
    courierId: row.courierId,
    kind: row.kind as LedgerEntryKind,
    amount: money(row.amount, row.currency),
    tax: money(row.taxAmount, row.currency),
    reference: row.reference,
    ...(row.deliveryId === null ? {} : { deliveryId: row.deliveryId }),
    ...(row.payoutLineId === null ? {} : { payoutLineId: row.payoutLineId }),
    ...(row.reversesEntryId === null
      ? {}
      : { reversesEntryId: row.reversesEntryId as Id<'LedgerEntry'> }),
    ...(row.reason === null ? {} : { reason: row.reason as AdjustmentReason | ReversalReason }),
    occurredAt: toInstant(row.occurredAt),
    recordedAt: toInstant(row.recordedAt),
  });
}

function balanceFrom(amount: bigint | null, tax: bigint | null, currency: string): Balance {
  const net = money(amount ?? 0n, currency);
  const taxed = money(tax ?? 0n, currency);
  return { amount: net, tax: taxed, total: addMoney(net, taxed) };
}

/**
 * {@link LedgerRepository} on `payouts.ledger_entries` and `payouts.courier_deliveries`, through
 * the open unit's guarded client: every `where` and every row pins the unit's Market and tenant.
 * It only reads and inserts; the database grants the application nothing else on these tables.
 */
export class PrismaLedgerRepository implements LedgerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async append(market: MarketContext, entries: readonly LedgerEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    const created = await this.prisma.tx(market).payoutsLedgerEntry.createMany({
      data: entries.map((entry) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: entry.id,
        courierId: entry.courierId,
        kind: entry.kind,
        amount: entry.amount.amount,
        taxAmount: entry.tax.amount,
        currency: entry.amount.currency,
        reference: entry.reference,
        deliveryId: entry.deliveryId ?? null,
        payoutLineId: entry.payoutLineId ?? null,
        reversesEntryId: entry.reversesEntryId ?? null,
        reason: entry.reason ?? null,
        occurredAt: toDate(entry.occurredAt),
        recordedAt: toDate(entry.recordedAt),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async findByReference(market: MarketContext, reference: string) {
    const row = await this.prisma.tx(market).payoutsLedgerEntry.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, reference },
      select: SELECT_ENTRY,
    });
    return row === null ? undefined : readEntry(row);
  }

  async entriesOfDelivery(market: MarketContext, deliveryId: string) {
    const rows = await this.prisma.tx(market).payoutsLedgerEntry.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      select: SELECT_ENTRY,
    });
    return rows.map(readEntry);
  }

  async recentEntries(market: MarketContext, courierId: string, limit: number) {
    const rows = await this.prisma.tx(market).payoutsLedgerEntry.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: SELECT_ENTRY,
    });
    return rows.map(readEntry);
  }

  async balanceOf(market: MarketContext, courierId: string, currency: string): Promise<Balance> {
    const sums = await this.prisma.tx(market).payoutsLedgerEntry.aggregate({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId, currency },
      _sum: { amount: true, taxAmount: true },
    });
    return balanceFrom(sums._sum.amount, sums._sum.taxAmount, currency);
  }

  async balancesBefore(
    market: MarketContext,
    cutoff: Temporal.Instant,
    currency: string,
  ): Promise<CourierBalance[]> {
    const groups = await this.prisma.tx(market).payoutsLedgerEntry.groupBy({
      by: ['courierId'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency,
        occurredAt: { lt: toDate(cutoff) },
      },
      _sum: { amount: true, taxAmount: true },
      orderBy: { courierId: 'asc' },
    });
    return groups.map((group) => ({
      courierId: group.courierId,
      balance: balanceFrom(group._sum.amount, group._sum.taxAmount, currency),
    }));
  }

  async deliveryEarning(market: MarketContext, deliveryId: string): Promise<Money | undefined> {
    const row = await this.prisma.tx(market).payoutsCourierDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      select: { earningAmount: true, currency: true },
    });
    if (row === null) return undefined;
    return money(row.earningAmount, row.currency);
  }

  async recordBoost(market: MarketContext, record: AssignmentBoostRecord): Promise<boolean> {
    const created = await this.prisma.tx(market).payoutsAssignmentBoost.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          deliveryId: record.deliveryId,
          courierId: record.courierId,
          percent: record.boost?.percent ?? null,
          capMinor: record.boost === null ? null : BigInt(record.boost.capMinor),
          currency: record.currency,
          recordedAt: toDate(record.recordedAt),
          assignedAt: toDate(record.assignedAt),
          assignmentVersion: record.assignmentVersion,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async boostOf(
    market: MarketContext,
    deliveryId: string,
    courierId: string,
  ): Promise<PayBoost | null> {
    // The latest few are enough: the latest one decides (boostForDelivery checks it again).
    const rows = await this.prisma.tx(market).payoutsAssignmentBoost.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: [{ assignedAt: 'desc' }, { assignmentVersion: 'desc' }],
      take: LATEST_ASSIGNMENTS_READ,
      select: {
        courierId: true,
        percent: true,
        capMinor: true,
        assignedAt: true,
        assignmentVersion: true,
      },
    });
    return boostForDelivery(
      rows.map((row) => ({
        courierId: row.courierId,
        boost:
          row.percent === null || row.capMinor === null
            ? null
            : { percent: row.percent, capMinor: Number(row.capMinor) },
        assignedAt: toInstant(row.assignedAt),
        assignmentVersion: row.assignmentVersion,
      })),
      courierId,
    );
  }

  async recordDelivery(market: MarketContext, record: CourierDeliveryRecord): Promise<boolean> {
    const { delivery, earning } = record;
    const text = (value: { readonly amount: bigint }) => value.amount.toString();
    const created = await this.prisma.tx(market).payoutsCourierDelivery.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          deliveryId: delivery.deliveryId,
          courierId: delivery.courierId,
          engagement: record.engagement,
          vehicle: delivery.vehicle,
          temperature: delivery.temperature,
          distanceMetres: delivery.distanceMetres,
          paidWaitingMinutes: earning.paidWaitingMinutes,
          breakdown: {
            base: text(earning.base),
            distance: text(earning.distance),
            coldChain: text(earning.coldChain),
            waiting: text(earning.waiting),
            boost: text(earning.boost),
          } satisfies Prisma.InputJsonObject,
          earningAmount: earning.total.amount,
          currency: earning.total.currency,
          deliveredAt: toDate(delivery.deliveredAt),
          recordedAt: toDate(record.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async earnedSince(
    market: MarketContext,
    courierId: string,
    since: Temporal.Instant,
    currency: string,
  ): Promise<Money> {
    const sums = await this.prisma.tx(market).payoutsLedgerEntry.aggregate({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        currency,
        // What was earned: neither a run's or a cash-out's debits (payouts, fees) nor their
        // reversals, which all carry the line or cash-out they belong to (handoff 97).
        payoutLineId: null,
        occurredAt: { gte: toDate(since) },
      },
      _sum: { amount: true, taxAmount: true },
    });
    return balanceFrom(sums._sum.amount, sums._sum.taxAmount, currency).total;
  }

  async deliveriesSince(
    market: MarketContext,
    courierId: string,
    since: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).payoutsCourierDelivery.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        deliveredAt: { gte: toDate(since) },
      },
    });
  }

  async settledBalanceOf(
    market: MarketContext,
    courierId: string,
    settledBefore: Temporal.Instant,
    currency: string,
  ): Promise<Balance> {
    // A debit's tax has its amount's sign (or is zero), so `amount < 0` finds every debit.
    const sums = await this.prisma.tx(market).payoutsLedgerEntry.aggregate({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        currency,
        OR: [{ occurredAt: { lt: toDate(settledBefore) } }, { amount: { lt: 0n } }],
      },
      _sum: { amount: true, taxAmount: true },
    });
    return balanceFrom(sums._sum.amount, sums._sum.taxAmount, currency);
  }

  async entriesBetween(
    market: MarketContext,
    courierId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ): Promise<LedgerEntry[]> {
    const rows = await this.prisma.tx(market).payoutsLedgerEntry.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        occurredAt: { gte: toDate(from), lt: toDate(to) },
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: SELECT_ENTRY,
    });
    return rows.map(readEntry);
  }

  async deliveriesBetween(
    market: MarketContext,
    courierId: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ): Promise<StatementDelivery[]> {
    const rows = await this.prisma.tx(market).payoutsCourierDelivery.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId,
        deliveredAt: { gte: toDate(from), lt: toDate(to) },
      },
      orderBy: [{ deliveredAt: 'asc' }, { deliveryId: 'asc' }],
      take: limit + 1,
      select: SELECT_DELIVERY,
    });
    return rows.map(readDelivery);
  }

  async deliveryOf(
    market: MarketContext,
    courierId: string,
    deliveryId: string,
  ): Promise<StatementDelivery | undefined> {
    const row = await this.prisma.tx(market).payoutsCourierDelivery.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierId, deliveryId },
      select: SELECT_DELIVERY,
    });
    return row === null ? undefined : readDelivery(row);
  }
}

const SELECT_DELIVERY = {
  deliveryId: true,
  engagement: true,
  vehicle: true,
  distanceMetres: true,
  paidWaitingMinutes: true,
  breakdown: true,
  earningAmount: true,
  currency: true,
  deliveredAt: true,
} as const;

const MINOR = /^-?(0|[1-9][0-9]{0,17})$/;

/** A delivery record as stored: the breakdown parts as decimal text (a part absent is zero). */
function readDelivery(row: {
  readonly deliveryId: string;
  readonly engagement: string;
  readonly vehicle: string;
  readonly distanceMetres: number;
  readonly paidWaitingMinutes: number;
  readonly breakdown: Prisma.JsonValue;
  readonly earningAmount: bigint;
  readonly currency: string;
  readonly deliveredAt: Date;
}): StatementDelivery {
  const parts =
    typeof row.breakdown === 'object' && row.breakdown !== null && !Array.isArray(row.breakdown)
      ? (row.breakdown as Record<string, unknown>)
      : {};
  const part = (name: string): Money => {
    const value = parts[name];
    return money(typeof value === 'string' && MINOR.test(value) ? BigInt(value) : 0n, row.currency);
  };
  return Object.freeze({
    deliveryId: row.deliveryId,
    engagement: row.engagement as Engagement,
    vehicle: row.vehicle as VehicleType,
    distanceMetres: row.distanceMetres,
    paidWaitingMinutes: row.paidWaitingMinutes,
    earning: {
      base: part('base'),
      distance: part('distance'),
      coldChain: part('coldChain'),
      waiting: part('waiting'),
      boost: part('boost'),
      total: money(row.earningAmount, row.currency),
    },
    deliveredAt: toInstant(row.deliveredAt),
  });
}

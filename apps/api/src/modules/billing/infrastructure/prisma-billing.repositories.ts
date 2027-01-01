import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DeliveryFeeTotal,
  FeeLineRepository,
  LineSelector,
  MerchantLineQuery,
  StatementFilter,
  StatementRepository,
} from '../application/ports';
import { FEE_KINDS, type FeeKind, type FeeLine } from '../domain/fee-lines';
import type { StatementPeriod } from '../domain/periods';
import type { KindTotals, Statement, StatementStatus } from '../domain/statement';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
/** A `date` column as a calendar day (Prisma reads it as midnight UTC). */
const toDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));
const dayDate = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00.000Z`);

interface LineRow {
  readonly id: string;
  readonly merchantId: string;
  readonly deliveryId: string;
  readonly kind: string;
  readonly sourceId: string;
  readonly amount: bigint;
  readonly tax: bigint;
  readonly currency: string;
  readonly checkoutFeeAmount: bigint | null;
  readonly deliveryNumber: bigint | null;
  readonly externalReference: string;
  readonly sellerName: string;
  readonly occurredAt: Date;
  readonly statementId: string | null;
  readonly capped: boolean;
  readonly createdAt: Date;
}

function lineOf(row: LineRow): FeeLine {
  return {
    id: row.id,
    merchantId: row.merchantId,
    deliveryId: row.deliveryId,
    kind: row.kind as FeeKind,
    sourceId: row.sourceId,
    amount: row.amount,
    tax: row.tax,
    currency: row.currency,
    checkoutFee: row.checkoutFeeAmount,
    deliveryNumber: row.deliveryNumber === null ? null : Number(row.deliveryNumber),
    externalReference: row.externalReference,
    sellerName: row.sellerName,
    occurredAt: toInstant(row.occurredAt),
    statementId: row.statementId,
    capped: row.capped,
    createdAt: toInstant(row.createdAt),
  };
}

const LISTING_ORDER = [{ occurredAt: 'asc' }, { id: 'asc' }] as const;

/** {@link FeeLineRepository} on `billing.fee_lines`, through the open unit's guarded client. */
export class PrismaFeeLineRepository implements FeeLineRepository {
  constructor(private readonly prisma: PrismaService) {}

  private where(market: MarketContext, selector: LineSelector): Prisma.BillingFeeLineWhereInput {
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    return selector.kind === 'statement'
      ? { ...scope, statementId: selector.statementId }
      : {
          ...scope,
          merchantId: selector.merchantId,
          statementId: null,
          occurredAt: { lt: toDate(selector.before) },
          currency: selector.currency,
        };
  }

  async insert(market: MarketContext, line: FeeLine): Promise<boolean> {
    const created = await this.prisma.tx(market).billingFeeLine.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: line.id,
          merchantId: line.merchantId,
          deliveryId: line.deliveryId,
          kind: line.kind,
          sourceId: line.sourceId,
          amount: line.amount,
          tax: line.tax,
          currency: line.currency,
          checkoutFeeAmount: line.checkoutFee,
          deliveryNumber: line.deliveryNumber === null ? null : BigInt(line.deliveryNumber),
          externalReference: line.externalReference,
          sellerName: line.sellerName.slice(0, 120),
          occurredAt: toDate(line.occurredAt),
          statementId: null,
          capped: line.capped,
          createdAt: toDate(line.createdAt),
        },
      ],
      // Any unique key (the source, or the one fee, cancellation fee and credit per delivery)
      // refuses the second line: the database settles two writers racing for the same delivery.
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async billedFor(market: MarketContext, deliveryId: string) {
    const sum = await this.prisma.tx(market).billingFeeLine.aggregate({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        kind: { in: ['delivery-fee', 'cancellation-fee'] },
      },
      _count: { _all: true },
      _sum: { amount: true, tax: true },
    });
    return {
      lines: sum._count._all,
      amount: sum._sum.amount ?? 0n,
      tax: sum._sum.tax ?? 0n,
    };
  }

  async creditedFor(market: MarketContext, deliveryId: string): Promise<bigint> {
    const sum = await this.prisma.tx(market).billingFeeLine.aggregate({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        kind: 'credit',
      },
      _sum: { amount: true },
    });
    return -(sum._sum.amount ?? 0n);
  }

  async totals(market: MarketContext, selector: LineSelector): Promise<KindTotals[]> {
    const where = this.where(market, selector);
    const tx = this.prisma.tx(market);
    const [groups, capped] = await Promise.all([
      tx.billingFeeLine.groupBy({
        by: ['kind'],
        where,
        _count: { _all: true },
        _sum: { amount: true, tax: true },
      }),
      tx.billingFeeLine.count({ where: { ...where, capped: true } }),
    ]);
    return FEE_KINDS.flatMap((kind) => {
      const group = groups.find((g) => g.kind === kind);
      if (group === undefined) return [];
      return [
        {
          kind,
          count: group._count._all,
          gross: group._sum.amount ?? 0n,
          tax: group._sum.tax ?? 0n,
          capped: kind === 'credit' ? capped : 0,
        },
      ];
    });
  }

  async reportedTotals(market: MarketContext, selector: LineSelector) {
    const sum = await this.prisma.tx(market).billingFeeLine.aggregate({
      where: {
        ...this.where(market, selector),
        kind: 'delivery-fee',
        checkoutFeeAmount: { not: null },
      },
      _count: { _all: true },
      _sum: { checkoutFeeAmount: true },
    });
    return { count: sum._count._all, checkoutTotal: sum._sum.checkoutFeeAmount ?? 0n };
  }

  async otherCurrencyCount(market: MarketContext, selector: LineSelector): Promise<number> {
    if (selector.kind !== 'open') return 0;
    return this.prisma.tx(market).billingFeeLine.count({
      where: { ...this.where(market, selector), currency: { not: selector.currency } },
    });
  }

  async reportedFees(
    market: MarketContext,
    selector: LineSelector,
    limit: number,
  ): Promise<FeeLine[]> {
    const rows = await this.prisma.tx(market).billingFeeLine.findMany({
      where: {
        ...this.where(market, selector),
        kind: 'delivery-fee',
        checkoutFeeAmount: { not: null },
      },
      orderBy: [...LISTING_ORDER],
      take: limit,
    });
    return rows.map(lineOf);
  }

  async page(
    market: MarketContext,
    selector: LineSelector,
    window: { readonly skip: number; readonly take: number },
  ) {
    const where = this.where(market, selector);
    const tx = this.prisma.tx(market);
    const [rows, total] = await Promise.all([
      tx.billingFeeLine.findMany({
        where,
        orderBy: [...LISTING_ORDER],
        skip: window.skip,
        take: window.take,
      }),
      tx.billingFeeLine.count({ where }),
    ]);
    return { lines: rows.map(lineOf), total };
  }

  async assign(market: MarketContext, selector: LineSelector, statementId: string) {
    const taken = await this.prisma.tx(market).billingFeeLine.updateMany({
      where: this.where(market, selector),
      data: { statementId },
    });
    return taken.count;
  }

  async findById(market: MarketContext, id: string): Promise<FeeLine | undefined> {
    const row = await this.prisma.tx(market).billingFeeLine.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
    });
    return row === null ? undefined : lineOf(row);
  }

  async deliveryTotal(
    market: MarketContext,
    deliveryId: string,
    merchantId?: string,
    upTo?: Pick<FeeLine, 'id' | 'createdAt'>,
  ): Promise<DeliveryFeeTotal | undefined> {
    // One currency per delivery (its booked quote's): grouped so a second one would show.
    const groups = await this.prisma.tx(market).billingFeeLine.groupBy({
      by: ['currency'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        ...(merchantId === undefined ? {} : { merchantId }),
        // The recorded order of the listing: lines before `upTo`, and `upTo` itself.
        ...(upTo === undefined
          ? {}
          : {
              OR: [
                { createdAt: { lt: toDate(upTo.createdAt) } },
                { createdAt: toDate(upTo.createdAt), id: { lte: upTo.id } },
              ],
            }),
      },
      _count: { _all: true },
      _sum: { amount: true, tax: true },
      orderBy: { currency: 'asc' },
    });
    const group = groups[0];
    if (group === undefined) return undefined;
    if (groups.length > 1) throw new Error(`billing: delivery ${deliveryId} has two currencies`);
    return {
      amount: group._sum.amount ?? 0n,
      tax: group._sum.tax ?? 0n,
      currency: group.currency,
      lines: group._count._all,
    };
  }

  async merchantLines(market: MarketContext, query: MerchantLineQuery): Promise<FeeLine[]> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const and: Prisma.BillingFeeLineWhereInput[] = [];
    if (query.after !== undefined) {
      const last = await tx.billingFeeLine.findFirst({
        where: { ...scope, merchantId: query.merchantId, id: query.after },
        select: { createdAt: true, id: true },
      });
      if (last === null) return [];
      and.push({
        OR: [
          { createdAt: { gt: last.createdAt } },
          { createdAt: last.createdAt, id: { gt: last.id } },
        ],
      });
    }
    const rows = await tx.billingFeeLine.findMany({
      where: {
        ...scope,
        merchantId: query.merchantId,
        ...(query.deliveryId === undefined ? {} : { deliveryId: query.deliveryId }),
        ...(query.externalReference === undefined
          ? {}
          : { externalReference: query.externalReference }),
        ...(query.recordedFrom === undefined
          ? {}
          : { createdAt: { gte: toDate(query.recordedFrom) } }),
        ...(and.length === 0 ? {} : { AND: and }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: query.limit,
    });
    return rows.map(lineOf);
  }
}

interface StatementRow {
  readonly id: string;
  readonly merchantId: string;
  readonly period: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly status: string;
  readonly currency: string;
  readonly net: bigint;
  readonly tax: bigint;
  readonly gross: bigint;
  readonly checkoutTotal: bigint;
  readonly checkoutReportedCount: number;
  readonly lineCount: number;
  readonly preparedBy: string;
  readonly preparedAt: Date;
  readonly issuedBy: string | null;
  readonly issuedAt: Date | null;
  readonly version: number;
}

function statementOf(row: StatementRow): Statement {
  return {
    id: row.id,
    merchantId: row.merchantId,
    period: row.period as StatementPeriod,
    periodStart: toDay(row.periodStart),
    periodEnd: toDay(row.periodEnd),
    status: row.status as StatementStatus,
    currency: row.currency,
    net: row.net,
    tax: row.tax,
    gross: row.gross,
    checkoutTotal: row.checkoutTotal,
    checkoutReportedCount: row.checkoutReportedCount,
    lineCount: row.lineCount,
    preparedBy: row.preparedBy,
    preparedAt: toInstant(row.preparedAt),
    issuedBy: row.issuedBy,
    issuedAt: row.issuedAt === null ? null : toInstant(row.issuedAt),
    version: row.version,
  };
}

/** {@link StatementRepository} on `billing.statements`. */
export class PrismaStatementRepository implements StatementRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(market: MarketContext, id: Id<'Statement'>) {
    const row = await this.prisma.tx(market).billingStatement.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
    });
    return row === null ? undefined : statementOf(row);
  }

  async findByPeriod(
    market: MarketContext,
    merchantId: string,
    period: StatementPeriod,
    periodStart: Temporal.PlainDate,
  ) {
    const row = await this.prisma.tx(market).billingStatement.findFirst({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        merchantId,
        period,
        periodStart: dayDate(periodStart),
      },
    });
    return row === null ? undefined : statementOf(row);
  }

  async list(market: MarketContext, filter: StatementFilter) {
    const rows = await this.prisma.tx(market).billingStatement.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        ...(filter.merchantId === undefined ? {} : { merchantId: filter.merchantId }),
        ...(filter.status === undefined ? {} : { status: filter.status }),
      },
      orderBy: [{ periodStart: 'desc' }, { period: 'asc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(statementOf);
  }

  async earlierDrafts(market: MarketContext, merchantId: string, periodStart: Temporal.PlainDate) {
    const rows = await this.prisma.tx(market).billingStatement.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        merchantId,
        status: 'draft',
        periodStart: { lt: dayDate(periodStart) },
      },
      orderBy: [{ periodStart: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    return rows.map(statementOf);
  }

  async insert(market: MarketContext, statement: Statement) {
    const created = await this.prisma.tx(market).billingStatement.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: statement.id,
          merchantId: statement.merchantId,
          period: statement.period,
          periodStart: dayDate(statement.periodStart),
          periodEnd: dayDate(statement.periodEnd),
          status: statement.status,
          currency: statement.currency,
          net: statement.net,
          tax: statement.tax,
          gross: statement.gross,
          checkoutTotal: statement.checkoutTotal,
          checkoutReportedCount: statement.checkoutReportedCount,
          lineCount: statement.lineCount,
          preparedBy: statement.preparedBy,
          preparedAt: toDate(statement.preparedAt),
          issuedBy: statement.issuedBy,
          issuedAt: statement.issuedAt === null ? null : toDate(statement.issuedAt),
          version: statement.version,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async update(market: MarketContext, statement: Statement, fromVersion: number) {
    const updated = await this.prisma.tx(market).billingStatement.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: statement.id,
        version: fromVersion,
        // An issued statement never changes again.
        status: 'draft',
      },
      data: {
        status: statement.status,
        net: statement.net,
        tax: statement.tax,
        gross: statement.gross,
        checkoutTotal: statement.checkoutTotal,
        checkoutReportedCount: statement.checkoutReportedCount,
        lineCount: statement.lineCount,
        preparedBy: statement.preparedBy,
        preparedAt: toDate(statement.preparedAt),
        issuedBy: statement.issuedBy,
        issuedAt: statement.issuedAt === null ? null : toDate(statement.issuedAt),
        version: statement.version,
      },
    });
    return updated.count === 1;
  }
}

import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { REPORT_ROW_CAP, type ReportFactStore } from '../application/ports';
import type {
  CancelReason,
  CourierCost,
  DeliveryFact,
  DeliveryMode,
  DispatchFact,
  FailureReason,
  ReportStatus,
  Temperature,
} from '../domain/report-facts';

/** Ids per `IN` list. */
const ID_CHUNK = 10_000;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface FactRow {
  readonly deliveryId: string;
  readonly deliveryVersion: number;
  readonly number: number | null;
  readonly merchantId: string;
  readonly sellerName: string;
  readonly serviceAreaCode: string;
  readonly dropoffSuburb: string | null;
  readonly mode: string;
  readonly temperature: string;
  readonly vehicle: string;
  readonly bookedAt: Date;
  readonly windowEnd: Date | null;
  readonly status: string;
  readonly courierAccountId: string | null;
  readonly dispatchOpenedAt: Date | null;
  readonly assignedAt: Date | null;
  readonly pickedUpAt: Date | null;
  readonly deliveredAt: Date | null;
  readonly failedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly failureReason: string | null;
  readonly cancelReason: string | null;
  readonly coldBreach: boolean;
  readonly feeAmount: bigint;
  readonly currency: string;
}

function factOf(row: FactRow): DeliveryFact {
  return {
    deliveryId: row.deliveryId,
    deliveryVersion: row.deliveryVersion,
    number: row.number,
    merchantId: row.merchantId,
    sellerName: row.sellerName,
    serviceAreaCode: row.serviceAreaCode,
    dropoffSuburb: row.dropoffSuburb,
    mode: row.mode as DeliveryMode,
    temperature: row.temperature as Temperature,
    vehicle: row.vehicle,
    bookedAt: toInstant(row.bookedAt),
    windowEnd: maybeInstant(row.windowEnd),
    status: row.status as ReportStatus,
    courierId: row.courierAccountId,
    dispatchOpenedAt: maybeInstant(row.dispatchOpenedAt),
    assignedAt: maybeInstant(row.assignedAt),
    pickedUpAt: maybeInstant(row.pickedUpAt),
    deliveredAt: maybeInstant(row.deliveredAt),
    failedAt: maybeInstant(row.failedAt),
    cancelledAt: maybeInstant(row.cancelledAt),
    failureReason: row.failureReason as FailureReason | null,
    cancelReason: row.cancelReason as CancelReason | null,
    coldBreach: row.coldBreach,
    feeMinor: Number(row.feeAmount),
    currency: row.currency,
  };
}

/** The columns a fact changes (everything but its keys and its booking time). */
function changes(fact: DeliveryFact, now: Date) {
  return {
    deliveryVersion: fact.deliveryVersion,
    number: fact.number,
    sellerName: fact.sellerName.slice(0, 200),
    serviceAreaCode: fact.serviceAreaCode,
    dropoffSuburb: fact.dropoffSuburb?.slice(0, 120) ?? null,
    mode: fact.mode,
    temperature: fact.temperature,
    vehicle: fact.vehicle,
    windowEnd: maybeDate(fact.windowEnd),
    status: fact.status,
    courierAccountId: fact.courierId,
    dispatchOpenedAt: maybeDate(fact.dispatchOpenedAt),
    assignedAt: maybeDate(fact.assignedAt),
    pickedUpAt: maybeDate(fact.pickedUpAt),
    deliveredAt: maybeDate(fact.deliveredAt),
    failedAt: maybeDate(fact.failedAt),
    cancelledAt: maybeDate(fact.cancelledAt),
    failureReason: fact.failureReason,
    cancelReason: fact.cancelReason,
    coldBreach: fact.coldBreach,
    feeAmount: BigInt(fact.feeMinor),
    currency: fact.currency,
    updatedAt: now,
  };
}

function dispatchOf(row: {
  readonly deliveryId: string;
  readonly offersSent: number;
  readonly rounds: number;
  readonly acceptedRound: number | null;
  readonly assignMethod: string | null;
  readonly exhausted: boolean;
}): DispatchFact {
  return {
    deliveryId: row.deliveryId,
    offersSent: row.offersSent,
    rounds: row.rounds,
    acceptedRound: row.acceptedRound,
    assignMethod: row.assignMethod as DispatchFact['assignMethod'],
    exhausted: row.exhausted,
  };
}

/** A save that lost a race with another event of the same delivery: the event is tried again. */
export class ReportFactConflict extends Error {
  constructor() {
    super('reporting fact changed meanwhile');
  }
}

/**
 * {@link ReportFactStore} over `reporting.delivery_facts`, `dispatch_facts` and `courier_costs`
 * (Prisma, no raw SQL). A fact row is replaced only while it still holds the version read
 * (optimistic: a lost race throws and the subscriber is tried again).
 */
export class PrismaReportFactStore implements ReportFactStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async findDelivery(market: MarketContext, deliveryId: string): Promise<DeliveryFact | undefined> {
    const row = await this.prisma.tx(market).reportingDeliveryFact.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
    return row === null ? undefined : factOf(row);
  }

  async saveDelivery(
    market: MarketContext,
    fact: DeliveryFact,
    expectedVersion: number | undefined,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const now = toDate(this.now());
    if (expectedVersion === undefined) {
      const created = await tx.reportingDeliveryFact.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            deliveryId: fact.deliveryId,
            merchantId: fact.merchantId,
            bookedAt: toDate(fact.bookedAt),
            ...changes(fact, now),
          },
        ],
        skipDuplicates: true,
      });
      if (created.count !== 1) throw new ReportFactConflict();
      return;
    }
    const updated = await tx.reportingDeliveryFact.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: fact.deliveryId,
        deliveryVersion: expectedVersion,
      },
      data: changes(fact, now),
    });
    if (updated.count !== 1) throw new ReportFactConflict();
  }

  async findDispatch(market: MarketContext, deliveryId: string): Promise<DispatchFact | undefined> {
    const row = await this.prisma.tx(market).reportingDispatchFact.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
    return row === null ? undefined : dispatchOf(row);
  }

  async saveDispatch(market: MarketContext, fact: DispatchFact): Promise<void> {
    const data = {
      offersSent: fact.offersSent,
      rounds: fact.rounds,
      acceptedRound: fact.acceptedRound,
      assignMethod: fact.assignMethod,
      exhausted: fact.exhausted,
    };
    await this.prisma.tx(market).reportingDispatchFact.upsert({
      where: {
        marketId: market.marketId,
        marketId_deliveryId: { marketId: market.marketId, deliveryId: fact.deliveryId },
      },
      create: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: fact.deliveryId,
        ...data,
      },
      update: data,
    });
  }

  async saveCourierCost(market: MarketContext, cost: CourierCost): Promise<void> {
    await this.prisma.tx(market).reportingCourierCost.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          deliveryId: cost.deliveryId,
          amount: BigInt(cost.amountMinor),
          currency: cost.currency,
        },
      ],
      skipDuplicates: true,
    });
  }

  async bookedSince(
    market: MarketContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
    serviceAreaCode: string | undefined,
  ) {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const facts = await tx.reportingDeliveryFact.findMany({
      where: {
        ...scope,
        bookedAt: { gte: toDate(since), lt: toDate(until) },
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      orderBy: { bookedAt: 'desc' },
      take: REPORT_ROW_CAP + 1,
    });
    if (facts.length === 0) return [];
    const ids = facts.map((fact) => fact.deliveryId);
    const dispatch = [];
    const costs = [];
    // In chunks: a statement takes at most 65,535 bound values.
    for (let start = 0; start < ids.length; start += ID_CHUNK) {
      const chunk = ids.slice(start, start + ID_CHUNK);
      dispatch.push(
        ...(await tx.reportingDispatchFact.findMany({
          where: { ...scope, deliveryId: { in: chunk } },
        })),
      );
      costs.push(
        ...(await tx.reportingCourierCost.findMany({
          where: { ...scope, deliveryId: { in: chunk } },
        })),
      );
    }
    const dispatchById = new Map(dispatch.map((row) => [row.deliveryId, dispatchOf(row)]));
    const costById = new Map(
      costs.map((row) => [
        row.deliveryId,
        { deliveryId: row.deliveryId, amountMinor: Number(row.amount), currency: row.currency },
      ]),
    );
    return facts.map((row) => ({
      fact: factOf(row),
      dispatch: dispatchById.get(row.deliveryId),
      cost: costById.get(row.deliveryId),
    }));
  }

  async volumes(market: MarketContext, since: Temporal.Instant, until: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      bookedAt: { gte: toDate(since), lt: toDate(until) },
      status: { not: 'CANCELLED' },
    };
    const total = await tx.reportingDeliveryFact.count({ where });
    const sellers = await tx.reportingDeliveryFact.groupBy({
      by: ['sellerName'],
      where,
      _count: { _all: true },
    });
    const couriers = await tx.reportingDeliveryFact.groupBy({
      by: ['courierAccountId'],
      where: { ...where, courierAccountId: { not: null } },
      _count: { _all: true },
    });
    const bySeller = new Map<string, number>();
    for (const row of sellers) {
      const key = row.sellerName.trim().toLowerCase();
      bySeller.set(key, (bySeller.get(key) ?? 0) + row._count._all);
    }
    return {
      total,
      bySeller,
      byCourier: new Map(
        couriers.map((row) => [row.courierAccountId ?? '', row._count._all] as const),
      ),
    };
  }
}

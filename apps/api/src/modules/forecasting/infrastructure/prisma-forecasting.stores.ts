import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  CourierTierStore,
  DemandCountRow,
  DemandFact,
  DemandStore,
  ForecastSnapshot,
  OpenShiftRepository,
  SnapshotStore,
} from '../application/ports';
import type { ForecastMethod } from '../domain/forecast';
import type { OpenShiftState, OpenShiftStatus } from '../domain/open-shift';

// Forecasting's tables (handoff 100) through Prisma, no raw SQL. Local days are `DATE` columns,
// written and read as UTC midnight of the day.

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
/** A local day as a `DATE` value (UTC midnight). */
const day = (text: string): Date => new Date(`${text}T00:00:00.000Z`);
const dayText = (date: Date): string => date.toISOString().slice(0, 10);

/** The most rows one count read answers: a bound for a very busy Market (8 weeks of quarters). */
const COUNT_ROW_CAP = 200_000;

/** {@link DemandStore} over `forecasting.demand`. */
export class PrismaDemandStore implements DemandStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async find(market: MarketContext, deliveryId: string): Promise<DemandFact | undefined> {
    const row = await this.prisma.tx(market).forecastingDemand.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
    if (row === null) return undefined;
    return {
      deliveryId: row.deliveryId,
      serviceAreaCode: row.serviceAreaCode,
      mode: row.mode as DemandFact['mode'],
      demandAt: toInstant(row.demandAt),
      date: dayText(row.localDate),
      quarter: row.quarter,
      cancelled: row.cancelled,
    };
  }

  async insert(market: MarketContext, fact: DemandFact): Promise<void> {
    await this.prisma.tx(market).forecastingDemand.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          deliveryId: fact.deliveryId,
          serviceAreaCode: fact.serviceAreaCode.slice(0, 64),
          mode: fact.mode,
          demandAt: toDate(fact.demandAt),
          localDate: day(fact.date),
          quarter: fact.quarter,
          cancelled: fact.cancelled,
          recordedAt: toDate(this.now()),
        },
      ],
      skipDuplicates: true,
    });
  }

  async markCancelled(market: MarketContext, deliveryId: string): Promise<void> {
    await this.prisma.tx(market).forecastingDemand.updateMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      data: { cancelled: true },
    });
  }

  async counts(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<DemandCountRow[]> {
    const rows = await this.prisma.tx(market).forecastingDemand.groupBy({
      by: ['serviceAreaCode', 'localDate', 'quarter'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        cancelled: false,
        localDate: { gte: day(from), lte: day(to) },
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      _count: { _all: true },
      orderBy: [{ localDate: 'asc' }, { quarter: 'asc' }, { serviceAreaCode: 'asc' }],
      take: COUNT_ROW_CAP,
    });
    return rows.map((row) => ({
      serviceAreaCode: row.serviceAreaCode,
      date: dayText(row.localDate),
      quarter: row.quarter,
      count: row._count._all,
    }));
  }

  async firstDates(market: MarketContext): Promise<ReadonlyMap<string, string>> {
    const rows = await this.prisma.tx(market).forecastingDemand.groupBy({
      by: ['serviceAreaCode'],
      where: { marketId: market.marketId, tenantId: market.tenantId, cancelled: false },
      _min: { localDate: true },
      orderBy: { serviceAreaCode: 'asc' },
    });
    return new Map(
      rows.flatMap((row) =>
        row._min.localDate === null ? [] : [[row.serviceAreaCode, dayText(row._min.localDate)]],
      ),
    );
  }
}

/** {@link SnapshotStore} over `forecasting.snapshots`. */
export class PrismaSnapshotStore implements SnapshotStore {
  constructor(private readonly prisma: PrismaService) {}

  async insertMissing(market: MarketContext, rows: readonly ForecastSnapshot[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { count } = await this.prisma.tx(market).forecastingSnapshot.createMany({
      data: rows.map((row) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        serviceAreaCode: row.serviceAreaCode.slice(0, 64),
        localDate: day(row.date),
        startQuarter: row.startQuarter,
        quarters: row.quarters,
        expectedTenths: Math.max(0, Math.round(row.expected * 10)),
        method: row.method,
        madeAt: toDate(row.madeAt),
      })),
      skipDuplicates: true,
    });
    return count;
  }

  async between(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<ForecastSnapshot[]> {
    const rows = await this.prisma.tx(market).forecastingSnapshot.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        localDate: { gte: day(from), lte: day(to) },
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      orderBy: [{ localDate: 'asc' }, { startQuarter: 'asc' }, { serviceAreaCode: 'asc' }],
      take: COUNT_ROW_CAP,
    });
    return rows.map((row) => ({
      serviceAreaCode: row.serviceAreaCode,
      date: dayText(row.localDate),
      startQuarter: row.startQuarter,
      quarters: row.quarters,
      expected: row.expectedTenths / 10,
      method: row.method as ForecastMethod,
      madeAt: toInstant(row.madeAt),
    }));
  }
}

interface ClaimRow {
  readonly openShiftId: string;
  readonly courierAccountId: string;
  readonly claimedAt: Date;
}

interface OpenShiftRow {
  readonly id: string;
  readonly serviceAreaCode: string;
  readonly localDate: Date;
  readonly startMinute: number;
  readonly minutes: number;
  readonly wanted: number;
  readonly status: string;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly cancelledAt: Date | null;
  readonly version: number;
}

function shiftOf(row: OpenShiftRow, claims: readonly ClaimRow[]): OpenShiftState {
  return {
    id: row.id as Id<'OpenShift'>,
    serviceAreaCode: row.serviceAreaCode,
    date: dayText(row.localDate),
    startMinute: row.startMinute,
    minutes: row.minutes,
    wanted: row.wanted,
    status: row.status as OpenShiftStatus,
    claims: claims
      .filter((claim) => claim.openShiftId === row.id)
      .sort((a, b) => a.claimedAt.getTime() - b.claimedAt.getTime())
      .map((claim) => ({
        courierAccountId: claim.courierAccountId,
        claimedAt: toInstant(claim.claimedAt),
      })),
    createdBy: row.createdBy,
    createdAt: toInstant(row.createdAt),
    cancelledAt: row.cancelledAt === null ? null : toInstant(row.cancelledAt),
    version: row.version,
  };
}

/** The most open shifts one read answers (a horizon of two weeks). */
const SHIFT_CAP = 2000;

/** {@link OpenShiftRepository} over `forecasting.open_shifts` and `open_shift_claims`. */
export class PrismaOpenShiftRepository implements OpenShiftRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The takers of these shifts. */
  private async claimsOf(market: MarketContext, ids: readonly string[]): Promise<ClaimRow[]> {
    if (ids.length === 0) return [];
    return this.prisma.tx(market).forecastingOpenShiftClaim.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        openShiftId: { in: [...ids] },
      },
      select: { openShiftId: true, courierAccountId: true, claimedAt: true },
    });
  }

  async find(market: MarketContext, id: Id<'OpenShift'>): Promise<OpenShiftState | undefined> {
    const row = await this.prisma.tx(market).forecastingOpenShift.findFirst({
      where: { id, marketId: market.marketId, tenantId: market.tenantId },
    });
    return row === null ? undefined : shiftOf(row, await this.claimsOf(market, [row.id]));
  }

  async save(
    market: MarketContext,
    shift: OpenShiftState,
    previousVersion: number | undefined,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    if (previousVersion === undefined) {
      await tx.forecastingOpenShift.createMany({
        data: [
          {
            id: shift.id,
            ...scope,
            serviceAreaCode: shift.serviceAreaCode.slice(0, 64),
            localDate: day(shift.date),
            startMinute: shift.startMinute,
            minutes: shift.minutes,
            wanted: shift.wanted,
            status: shift.status,
            createdBy: shift.createdBy,
            createdAt: toDate(shift.createdAt),
            cancelledAt: shift.cancelledAt === null ? null : toDate(shift.cancelledAt),
            version: shift.version,
          },
        ],
      });
    } else {
      const updated = await tx.forecastingOpenShift.updateMany({
        where: { id: shift.id, ...scope, version: previousVersion },
        data: {
          status: shift.status,
          cancelledAt: shift.cancelledAt === null ? null : toDate(shift.cancelledAt),
          version: shift.version,
        },
      });
      if (updated.count !== 1) throw new StaleAggregateError('ForecastingOpenShift', shift.id);
    }
    // The takers: insert the new ones, delete the ones let go.
    const stored = await tx.forecastingOpenShiftClaim.findMany({
      where: { ...scope, openShiftId: shift.id },
      select: { courierAccountId: true },
    });
    const kept = new Set(shift.claims.map((claim) => claim.courierAccountId));
    const had = new Set(stored.map((claim) => claim.courierAccountId));
    const gone = [...had].filter((account) => !kept.has(account));
    if (gone.length > 0) {
      await tx.forecastingOpenShiftClaim.deleteMany({
        where: { ...scope, openShiftId: shift.id, courierAccountId: { in: gone } },
      });
    }
    const added = shift.claims.filter((claim) => !had.has(claim.courierAccountId));
    if (added.length > 0) {
      await tx.forecastingOpenShiftClaim.createMany({
        data: added.map((claim) => ({
          ...scope,
          openShiftId: shift.id,
          courierAccountId: claim.courierAccountId.slice(0, 64),
          localDate: day(shift.date),
          claimedAt: toDate(claim.claimedAt),
        })),
      });
    }
  }

  async between(
    market: MarketContext,
    from: string,
    to: string,
    serviceAreaCode?: string,
  ): Promise<OpenShiftState[]> {
    const rows = await this.prisma.tx(market).forecastingOpenShift.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        localDate: { gte: day(from), lte: day(to) },
        ...(serviceAreaCode === undefined ? {} : { serviceAreaCode }),
      },
      orderBy: [{ localDate: 'asc' }, { startMinute: 'asc' }, { id: 'asc' }],
      take: SHIFT_CAP,
    });
    const claims = await this.claimsOf(
      market,
      rows.map((row) => row.id),
    );
    return rows.map((row) => shiftOf(row, claims));
  }

  async claimsOn(market: MarketContext, accountId: string, date: string): Promise<number> {
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const taken = await this.prisma.tx(market).forecastingOpenShiftClaim.findMany({
      where: { ...scope, courierAccountId: accountId, localDate: day(date) },
      select: { openShiftId: true },
    });
    if (taken.length === 0) return 0;
    return this.prisma.tx(market).forecastingOpenShift.count({
      where: { ...scope, id: { in: taken.map((claim) => claim.openShiftId) }, status: 'open' },
    });
  }
}

/** {@link CourierTierStore} over `forecasting.courier_tiers` (handoff 98). */
export class PrismaCourierTierStore implements CourierTierStore {
  constructor(private readonly prisma: PrismaService) {}

  async rankOf(market: MarketContext, accountId: string): Promise<number> {
    const row = await this.prisma.tx(market).forecastingCourierTier.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, courierAccountId: accountId },
      select: { rank: true },
    });
    return row?.rank ?? 0;
  }

  async set(
    market: MarketContext,
    accountId: string,
    rank: number,
    changedAt: Temporal.Instant,
  ): Promise<void> {
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const at = toDate(changedAt);
    const existing = await this.prisma.tx(market).forecastingCourierTier.findFirst({
      where: { ...scope, courierAccountId: accountId },
      select: { changedAt: true },
    });
    if (existing === null) {
      await this.prisma.tx(market).forecastingCourierTier.createMany({
        data: [{ ...scope, courierAccountId: accountId, rank, changedAt: at }],
        skipDuplicates: true,
      });
      return;
    }
    if (existing.changedAt.getTime() > at.getTime()) return;
    await this.prisma.tx(market).forecastingCourierTier.updateMany({
      where: { ...scope, courierAccountId: accountId },
      data: { rank, changedAt: at },
    });
  }
}

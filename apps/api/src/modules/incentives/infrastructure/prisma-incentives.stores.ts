import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  AwardMode,
  AwardRow,
  AwardStore,
  AwardTotals,
  CampaignQuery,
  CampaignRepository,
  CampaignSpend,
  CourierTierRow,
  FactStore,
  TierStore,
} from '../application/ports';
import type { CampaignRule, CampaignState, StoredStatus } from '../domain/campaign';
import type { DeliveryFact, OnlineSpan } from '../domain/evaluation';

// Incentives' tables (handoff 98) through Prisma, no raw SQL. Local days are `DATE` columns,
// written and read as UTC midnight of the day.

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const day = (text: string): Date => new Date(`${text}T00:00:00.000Z`);
const dayText = (date: Date): string => date.toISOString().slice(0, 10);

/** The most rows one read answers: a bound for a very busy Market. */
const ROW_CAP = 100_000;

type CampaignRow = {
  id: string;
  kind: string;
  name: string;
  status: string;
  rule: unknown;
  areas: string[];
  fromDate: Date;
  toDate: Date;
  dailyFromMinute: number | null;
  dailyToMinute: number | null;
  weekdays: number[];
  startsAt: Date;
  endsAt: Date;
  budgetMinor: bigint;
  currency: string;
  createdBy: string;
  createdAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  cancelledBy: string | null;
  cancelledAt: Date | null;
  version: number;
};

function campaignOf(row: CampaignRow): CampaignState {
  return Object.freeze({
    id: row.id as Id<'Campaign'>,
    name: row.name,
    status: row.status as StoredStatus,
    rule: { ...(row.rule as object), kind: row.kind } as CampaignRule,
    schedule: {
      from: dayText(row.fromDate),
      to: dayText(row.toDate),
      dailyFrom: row.dailyFromMinute,
      dailyTo: row.dailyToMinute,
      weekdays: row.weekdays,
    },
    areas: row.areas,
    startsAt: toInstant(row.startsAt),
    endsAt: toInstant(row.endsAt),
    budgetMinor: row.budgetMinor,
    currency: row.currency,
    createdBy: row.createdBy,
    createdAt: toInstant(row.createdAt),
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
    decisionNote: row.decisionNote,
    cancelledBy: row.cancelledBy,
    cancelledAt: row.cancelledAt === null ? null : toInstant(row.cancelledAt),
    version: row.version,
  });
}

/** The rule's own fields (its kind is a column). */
function ruleJson(rule: CampaignRule): Record<string, number> {
  return Object.fromEntries(Object.entries(rule).filter(([key]) => key !== 'kind')) as Record<
    string,
    number
  >;
}

/** {@link CampaignRepository} over `incentives.campaigns`. */
export class PrismaCampaignRepository implements CampaignRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async find(market: MarketContext, id: Id<'Campaign'>): Promise<CampaignState | undefined> {
    const row = await this.prisma
      .tx(market)
      .incentivesCampaign.findFirst({ where: { ...this.scope(market), id } });
    return row === null ? undefined : campaignOf(row);
  }

  async save(
    market: MarketContext,
    campaign: CampaignState,
    previousVersion: number | undefined,
  ): Promise<void> {
    const moving = {
      status: campaign.status,
      decidedBy: campaign.decidedBy,
      decidedAt: campaign.decidedAt === null ? null : toDate(campaign.decidedAt),
      decisionNote: campaign.decisionNote,
      cancelledBy: campaign.cancelledBy,
      cancelledAt: campaign.cancelledAt === null ? null : toDate(campaign.cancelledAt),
      version: campaign.version,
    };
    if (previousVersion === undefined) {
      await this.prisma.tx(market).incentivesCampaign.create({
        data: {
          ...this.scope(market),
          id: campaign.id,
          kind: campaign.rule.kind,
          name: campaign.name,
          rule: ruleJson(campaign.rule),
          areas: [...campaign.areas],
          fromDate: day(campaign.schedule.from),
          toDate: day(campaign.schedule.to),
          dailyFromMinute: campaign.schedule.dailyFrom,
          dailyToMinute: campaign.schedule.dailyTo,
          weekdays: [...campaign.schedule.weekdays],
          startsAt: toDate(campaign.startsAt),
          endsAt: toDate(campaign.endsAt),
          budgetMinor: campaign.budgetMinor,
          currency: campaign.currency,
          createdBy: campaign.createdBy,
          createdAt: toDate(campaign.createdAt),
          ...moving,
        },
      });
      return;
    }
    const updated = await this.prisma.tx(market).incentivesCampaign.updateMany({
      where: { ...this.scope(market), id: campaign.id, version: previousVersion },
      data: moving,
    });
    if (updated.count !== 1) throw new StaleAggregateError('incentives.campaign', campaign.id);
  }

  async list(market: MarketContext, query: CampaignQuery): Promise<CampaignState[]> {
    let cursorAt: Date | undefined;
    if (query.after !== undefined) {
      const at = await this.prisma.tx(market).incentivesCampaign.findFirst({
        where: { ...this.scope(market), id: query.after },
        select: { createdAt: true },
      });
      cursorAt = at?.createdAt;
    }
    const rows = await this.prisma.tx(market).incentivesCampaign.findMany({
      where: {
        ...this.scope(market),
        ...(query.statuses === undefined ? {} : { status: { in: [...query.statuses] } }),
        ...(query.endsAfter === undefined ? {} : { endsAt: { gt: toDate(query.endsAfter) } }),
        ...(query.endsBefore === undefined ? {} : { endsAt: { lte: toDate(query.endsBefore) } }),
        ...(cursorAt === undefined || query.after === undefined
          ? {}
          : {
              OR: [
                { createdAt: { lt: cursorAt } },
                { createdAt: cursorAt, id: { lt: query.after } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.map(campaignOf);
  }

  async countOpen(market: MarketContext, now: Temporal.Instant): Promise<number> {
    return this.prisma.tx(market).incentivesCampaign.count({
      where: {
        ...this.scope(market),
        OR: [{ status: 'pending' }, { status: 'approved', endsAt: { gt: toDate(now) } }],
      },
    });
  }

  async toEvaluate(
    market: MarketContext,
    now: Temporal.Instant,
    since: Temporal.Instant,
  ): Promise<CampaignState[]> {
    const rows = await this.prisma.tx(market).incentivesCampaign.findMany({
      where: {
        ...this.scope(market),
        status: 'approved',
        startsAt: { lte: toDate(now) },
        endsAt: { gte: toDate(since) },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows.map(campaignOf);
  }

  async byIds(market: MarketContext, ids: readonly string[]): Promise<CampaignState[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).incentivesCampaign.findMany({
      where: { ...this.scope(market), id: { in: [...ids] } },
    });
    return rows.map(campaignOf);
  }
}

type AwardDbRow = {
  id: string;
  campaignId: string;
  courierId: string;
  reason: string;
  amountMinor: bigint;
  currency: string;
  mode: string;
  localDate: Date;
  recordedAt: Date;
};

const awardOf = (row: AwardDbRow): AwardRow => ({
  id: row.id as Id<'Award'>,
  campaignId: row.campaignId,
  courierId: row.courierId,
  reason: row.reason,
  amountMinor: row.amountMinor,
  currency: row.currency,
  mode: row.mode as AwardMode,
  date: dayText(row.localDate),
  recordedAt: toInstant(row.recordedAt),
});

/** {@link AwardStore} over `incentives.awards`. */
export class PrismaAwardStore implements AwardStore {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async keysOf(market: MarketContext, campaignId: string): Promise<Set<string>> {
    const rows = await this.prisma.tx(market).incentivesAward.findMany({
      where: { ...this.scope(market), campaignId },
      select: { courierId: true, reason: true },
      take: ROW_CAP,
    });
    return new Set(rows.map((row) => `${row.courierId}|${row.reason}`));
  }

  async spendOf(
    market: MarketContext,
    campaignIds: readonly string[],
  ): Promise<Map<string, CampaignSpend>> {
    if (campaignIds.length === 0) return new Map();
    const where = { ...this.scope(market), campaignId: { in: [...campaignIds] } };
    const sums = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['campaignId'],
      where,
      _sum: { amountMinor: true },
      _count: { _all: true },
      orderBy: { campaignId: 'asc' },
    });
    const couriers = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['campaignId', 'courierId'],
      where,
      orderBy: [{ campaignId: 'asc' }, { courierId: 'asc' }],
      take: ROW_CAP,
    });
    const perCampaign = new Map<string, number>();
    for (const row of couriers) {
      perCampaign.set(row.campaignId, (perCampaign.get(row.campaignId) ?? 0) + 1);
    }
    return new Map(
      sums.map((row) => [
        row.campaignId,
        {
          spentMinor: row._sum.amountMinor ?? 0n,
          awards: row._count._all,
          couriers: perCampaign.get(row.campaignId) ?? 0,
        },
      ]),
    );
  }

  async insert(market: MarketContext, awards: readonly AwardRow[]): Promise<Set<string>> {
    const inserted = new Set<string>();
    for (const award of awards) {
      const result = await this.prisma.tx(market).incentivesAward.createMany({
        data: [
          {
            ...this.scope(market),
            id: award.id,
            campaignId: award.campaignId,
            courierId: award.courierId,
            reason: award.reason,
            amountMinor: award.amountMinor,
            currency: award.currency,
            mode: award.mode,
            localDate: day(award.date),
            recordedAt: toDate(award.recordedAt),
          },
        ],
        skipDuplicates: true,
      });
      if (result.count === 1) inserted.add(award.id);
    }
    return inserted;
  }

  async courierDays(
    market: MarketContext,
    courierIds: readonly string[],
    from: string,
    to: string,
    mode: AwardMode,
  ): Promise<Map<string, bigint>> {
    if (courierIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['courierId', 'localDate'],
      where: {
        ...this.scope(market),
        mode,
        courierId: { in: [...courierIds] },
        localDate: { gte: day(from), lte: day(to) },
      },
      _sum: { amountMinor: true },
      orderBy: [{ courierId: 'asc' }, { localDate: 'asc' }],
      take: ROW_CAP,
    });
    return new Map(
      rows.map((row) => [`${row.courierId}|${dayText(row.localDate)}`, row._sum.amountMinor ?? 0n]),
    );
  }

  async total(market: MarketContext, from: string, to: string, mode: AwardMode): Promise<bigint> {
    const sum = await this.prisma.tx(market).incentivesAward.aggregate({
      where: { ...this.scope(market), mode, localDate: { gte: day(from), lte: day(to) } },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  async listOf(
    market: MarketContext,
    campaignId: string,
    after: string | undefined,
    limit: number,
  ): Promise<AwardRow[]> {
    let cursor: Date | undefined;
    if (after !== undefined) {
      const row = await this.prisma.tx(market).incentivesAward.findFirst({
        where: { ...this.scope(market), id: after },
        select: { recordedAt: true },
      });
      cursor = row?.recordedAt;
    }
    const rows = await this.prisma.tx(market).incentivesAward.findMany({
      where: {
        ...this.scope(market),
        campaignId,
        ...(cursor === undefined || after === undefined
          ? {}
          : { OR: [{ recordedAt: { lt: cursor } }, { recordedAt: cursor, id: { lt: after } }] }),
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(awardOf);
  }

  async totalsByCampaign(market: MarketContext, from: string, to: string): Promise<AwardTotals[]> {
    const where = { ...this.scope(market), localDate: { gte: day(from), lte: day(to) } };
    const sums = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['campaignId', 'mode'],
      where,
      _sum: { amountMinor: true },
      _count: { _all: true },
      orderBy: [{ campaignId: 'asc' }, { mode: 'asc' }],
      take: ROW_CAP,
    });
    const couriers = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['campaignId', 'mode', 'courierId'],
      where,
      orderBy: [{ campaignId: 'asc' }, { mode: 'asc' }, { courierId: 'asc' }],
      take: ROW_CAP,
    });
    const count = new Map<string, number>();
    for (const row of couriers) {
      const key = `${row.campaignId}|${row.mode}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    return sums.map((row) => ({
      campaignId: row.campaignId,
      mode: row.mode as AwardMode,
      amountMinor: row._sum.amountMinor ?? 0n,
      awards: row._count._all,
      couriers: count.get(`${row.campaignId}|${row.mode}`) ?? 0,
    }));
  }

  async totalsByDay(
    market: MarketContext,
    from: string,
    to: string,
  ): Promise<{ date: string; mode: AwardMode; amountMinor: bigint }[]> {
    const rows = await this.prisma.tx(market).incentivesAward.groupBy({
      by: ['localDate', 'mode'],
      where: { ...this.scope(market), localDate: { gte: day(from), lte: day(to) } },
      _sum: { amountMinor: true },
      orderBy: [{ localDate: 'asc' }, { mode: 'asc' }],
    });
    return rows.map((row) => ({
      date: dayText(row.localDate),
      mode: row.mode as AwardMode,
      amountMinor: row._sum.amountMinor ?? 0n,
    }));
  }

  async ofCourier(
    market: MarketContext,
    courierId: string,
    campaignIds: readonly string[],
    mode: AwardMode,
  ): Promise<AwardRow[]> {
    if (campaignIds.length === 0) return [];
    const rows = await this.prisma.tx(market).incentivesAward.findMany({
      where: { ...this.scope(market), courierId, mode, campaignId: { in: [...campaignIds] } },
      take: ROW_CAP,
    });
    return rows.map(awardOf);
  }
}

type DeliveryDbRow = {
  deliveryId: string;
  courierId: string;
  serviceAreaCode: string;
  deliveredAt: Date;
  localDate: Date;
  localMinute: number;
  payStatus: string;
  earningMinor: bigint | null;
};

const factOf = (row: DeliveryDbRow): DeliveryFact => ({
  deliveryId: row.deliveryId,
  courierId: row.courierId,
  serviceAreaCode: row.serviceAreaCode,
  deliveredAt: toInstant(row.deliveredAt),
  date: dayText(row.localDate),
  minute: row.localMinute,
  payStatus: row.payStatus as DeliveryFact['payStatus'],
  earningMinor: row.earningMinor,
});

/** {@link FactStore} over `incentives.deliveries`, `bookings` and `online_sessions`. */
export class PrismaFactStore implements FactStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async insertDelivery(market: MarketContext, fact: DeliveryFact): Promise<void> {
    await this.prisma.tx(market).incentivesDelivery.createMany({
      data: [
        {
          ...this.scope(market),
          deliveryId: fact.deliveryId,
          courierId: fact.courierId,
          serviceAreaCode: fact.serviceAreaCode.slice(0, 64),
          deliveredAt: toDate(fact.deliveredAt),
          localDate: day(fact.date),
          localMinute: fact.minute,
          payStatus: fact.payStatus,
          earningMinor: fact.earningMinor,
          recordedAt: toDate(this.now()),
        },
      ],
      skipDuplicates: true,
    });
  }

  async pendingPay(market: MarketContext, limit: number): Promise<DeliveryFact[]> {
    const rows = await this.prisma.tx(market).incentivesDelivery.findMany({
      where: { ...this.scope(market), payStatus: 'pending' },
      orderBy: [{ deliveredAt: 'asc' }],
      take: limit,
    });
    return rows.map(factOf);
  }

  async setPay(
    market: MarketContext,
    deliveryId: string,
    status: 'paid' | 'unpaid',
    earningMinor: bigint | null,
  ): Promise<void> {
    await this.prisma.tx(market).incentivesDelivery.updateMany({
      where: { ...this.scope(market), deliveryId, payStatus: 'pending' },
      data: { payStatus: status, earningMinor },
    });
  }

  async deliveries(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    filter?: { readonly areas?: readonly string[]; readonly courierId?: string },
  ): Promise<DeliveryFact[]> {
    const rows = await this.prisma.tx(market).incentivesDelivery.findMany({
      where: {
        ...this.scope(market),
        deliveredAt: { gte: toDate(from), lt: toDate(to) },
        ...(filter?.areas === undefined || filter.areas.length === 0
          ? {}
          : { serviceAreaCode: { in: [...filter.areas] } }),
        ...(filter?.courierId === undefined ? {} : { courierId: filter.courierId }),
      },
      orderBy: [{ deliveredAt: 'asc' }, { deliveryId: 'asc' }],
      take: ROW_CAP,
    });
    return rows.map(factOf);
  }

  async countsByCourier(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.tx(market).incentivesDelivery.groupBy({
      by: ['courierId'],
      where: { ...this.scope(market), deliveredAt: { gte: toDate(since) } },
      _count: { _all: true },
      orderBy: { courierId: 'asc' },
      take: ROW_CAP,
    });
    return new Map(rows.map((row) => [row.courierId, row._count._all]));
  }

  async insertBooking(
    market: MarketContext,
    booking: { deliveryId: string; serviceAreaCode: string; bookedAt: Temporal.Instant },
  ): Promise<void> {
    await this.prisma.tx(market).incentivesBooking.createMany({
      data: [
        {
          ...this.scope(market),
          deliveryId: booking.deliveryId,
          serviceAreaCode: booking.serviceAreaCode.slice(0, 64),
          bookedAt: toDate(booking.bookedAt),
        },
      ],
      skipDuplicates: true,
    });
  }

  async bookingsByArea(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.tx(market).incentivesBooking.groupBy({
      by: ['serviceAreaCode'],
      where: { ...this.scope(market), bookedAt: { gte: toDate(since) } },
      _count: { _all: true },
      orderBy: { serviceAreaCode: 'asc' },
    });
    return new Map(rows.map((row) => [row.serviceAreaCode, row._count._all]));
  }

  async wentOnline(
    market: MarketContext,
    id: string,
    courierId: string,
    at: Temporal.Instant,
  ): Promise<void> {
    const open = await this.prisma.tx(market).incentivesOnlineSession.findFirst({
      where: { ...this.scope(market), courierId, endedAt: null },
      select: { id: true },
    });
    if (open !== null) return;
    await this.prisma.tx(market).incentivesOnlineSession.create({
      data: { ...this.scope(market), id, courierId, startedAt: toDate(at), endedAt: null },
    });
  }

  async wentOffline(market: MarketContext, courierId: string, at: Temporal.Instant): Promise<void> {
    await this.prisma.tx(market).incentivesOnlineSession.updateMany({
      where: { ...this.scope(market), courierId, endedAt: null, startedAt: { lte: toDate(at) } },
      data: { endedAt: toDate(at) },
    });
  }

  async online(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    courierIds?: readonly string[],
  ): Promise<OnlineSpan[]> {
    if (courierIds !== undefined && courierIds.length === 0) return [];
    const rows = await this.prisma.tx(market).incentivesOnlineSession.findMany({
      where: {
        ...this.scope(market),
        startedAt: { lt: toDate(to) },
        OR: [{ endedAt: null }, { endedAt: { gt: toDate(from) } }],
        ...(courierIds === undefined ? {} : { courierId: { in: [...courierIds] } }),
      },
      orderBy: [{ startedAt: 'asc' }],
      take: ROW_CAP,
    });
    return rows.map((row) => ({
      courierId: row.courierId,
      start: toInstant(row.startedAt),
      end: row.endedAt === null ? null : toInstant(row.endedAt),
    }));
  }

  async purge(
    market: MarketContext,
    cutoffs: {
      readonly bookings: Temporal.Instant;
      readonly deliveries: Temporal.Instant;
      readonly online: Temporal.Instant;
    },
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const bookings = await tx.incentivesBooking.deleteMany({
      where: { ...this.scope(market), bookedAt: { lt: toDate(cutoffs.bookings) } },
    });
    const deliveries = await tx.incentivesDelivery.deleteMany({
      where: { ...this.scope(market), deliveredAt: { lt: toDate(cutoffs.deliveries) } },
    });
    const online = await tx.incentivesOnlineSession.deleteMany({
      where: { ...this.scope(market), endedAt: { lt: toDate(cutoffs.online) } },
    });
    return bookings.count + deliveries.count + online.count;
  }
}

/** {@link TierStore} over `incentives.courier_tiers`. */
export class PrismaTierStore implements TierStore {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  private rowOf(row: {
    id: string;
    courierId: string;
    rank: number;
    deliveries: number;
    publishedRank: number | null;
    version: number;
  }): CourierTierRow {
    return {
      id: row.id as Id<'CourierTier'>,
      courierId: row.courierId,
      rank: row.rank,
      deliveries: row.deliveries,
      publishedRank: row.publishedRank,
      version: row.version,
    };
  }

  async all(market: MarketContext): Promise<Map<string, CourierTierRow>> {
    const rows = await this.prisma.tx(market).incentivesCourierTier.findMany({
      where: this.scope(market),
      take: ROW_CAP,
    });
    return new Map(rows.map((row) => [row.courierId, this.rowOf(row)]));
  }

  async find(market: MarketContext, courierId: string): Promise<CourierTierRow | undefined> {
    const row = await this.prisma.tx(market).incentivesCourierTier.findFirst({
      where: { ...this.scope(market), courierId },
    });
    return row === null ? undefined : this.rowOf(row);
  }

  async save(
    market: MarketContext,
    row: CourierTierRow,
    previousVersion: number | undefined,
    at: Temporal.Instant,
  ): Promise<void> {
    const data = {
      rank: row.rank,
      deliveries: row.deliveries,
      publishedRank: row.publishedRank,
      updatedAt: toDate(at),
      version: row.version,
    };
    if (previousVersion === undefined) {
      await this.prisma.tx(market).incentivesCourierTier.create({
        data: { ...this.scope(market), id: row.id, courierId: row.courierId, ...data },
      });
      return;
    }
    const updated = await this.prisma.tx(market).incentivesCourierTier.updateMany({
      where: { ...this.scope(market), id: row.id, version: previousVersion },
      data,
    });
    if (updated.count !== 1) throw new StaleAggregateError('incentives.courier-tier', row.id);
  }

  async countsByRank(market: MarketContext): Promise<Map<number, number>> {
    const rows = await this.prisma.tx(market).incentivesCourierTier.groupBy({
      by: ['rank'],
      where: this.scope(market),
      _count: { _all: true },
      orderBy: { rank: 'asc' },
    });
    return new Map(rows.map((row) => [row.rank, row._count._all]));
  }
}

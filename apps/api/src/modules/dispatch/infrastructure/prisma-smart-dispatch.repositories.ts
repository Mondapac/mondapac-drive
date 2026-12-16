import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CourierHoldRepository,
  DispatchPauseRepository,
  RoutingUsageRepository,
} from '../application/ports';
import type { DispatchPause } from '../domain/smart-dispatch';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** The most open pauses read at once: one per area and the Market is far below it. */
const MAX_OPEN_PAUSES = 200;

interface PauseRow {
  readonly id: string;
  readonly serviceAreaCode: string | null;
  readonly reason: string;
  readonly pausedBy: string;
  readonly pausedAt: Date;
  readonly resumeAt: Date | null;
  readonly endedAt: Date | null;
}

const SELECT_PAUSE = {
  id: true,
  serviceAreaCode: true,
  reason: true,
  pausedBy: true,
  pausedAt: true,
  resumeAt: true,
  endedAt: true,
} as const;

function readPause(row: PauseRow): DispatchPause {
  return {
    id: row.id as Id<'DispatchPause'>,
    serviceAreaCode: row.serviceAreaCode,
    reason: row.reason,
    pausedBy: row.pausedBy,
    pausedAt: toInstant(row.pausedAt),
    resumeAt: row.resumeAt === null ? null : toInstant(row.resumeAt),
    endedAt: row.endedAt === null ? null : toInstant(row.endedAt),
  };
}

/** {@link DispatchPauseRepository} on `dispatch.pauses`, through the unit's guarded client. */
export class PrismaDispatchPauseRepository implements DispatchPauseRepository {
  constructor(private readonly prisma: PrismaService) {}

  async active(market: MarketContext, now: Temporal.Instant): Promise<DispatchPause[]> {
    const rows = await this.prisma.tx(market).dispatchPause.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        endedAt: null,
        OR: [{ resumeAt: null }, { resumeAt: { gt: toDate(now) } }],
      },
      orderBy: [{ pausedAt: 'asc' }, { id: 'asc' }],
      take: MAX_OPEN_PAUSES,
      select: SELECT_PAUSE,
    });
    return rows.map(readPause);
  }

  async lapsed(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<DispatchPause[]> {
    const rows = await this.prisma.tx(market).dispatchPause.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        endedAt: null,
        resumeAt: { lte: toDate(now) },
      },
      orderBy: [{ resumeAt: 'asc' }, { id: 'asc' }],
      take: Math.min(limit, MAX_OPEN_PAUSES),
      select: SELECT_PAUSE,
    });
    return rows.map(readPause);
  }

  async findById(market: MarketContext, id: Id<'DispatchPause'>) {
    const row = await this.prisma.tx(market).dispatchPause.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, id },
      select: SELECT_PAUSE,
    });
    return row === null ? undefined : readPause(row);
  }

  async insert(market: MarketContext, pause: DispatchPause): Promise<void> {
    await this.prisma.tx(market).dispatchPause.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: pause.id,
        serviceAreaCode: pause.serviceAreaCode,
        reason: pause.reason,
        pausedBy: pause.pausedBy,
        pausedAt: toDate(pause.pausedAt),
        resumeAt: pause.resumeAt === null ? null : toDate(pause.resumeAt),
      },
    });
  }

  async end(
    market: MarketContext,
    id: Id<'DispatchPause'>,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).dispatchPause.updateMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, id, endedAt: null },
      data: { endedBy: by, endedAt: toDate(at) },
    });
    return updated.count === 1;
  }
}

/** {@link CourierHoldRepository} on `dispatch.courier_holds`. */
export class PrismaCourierHoldRepository implements CourierHoldRepository {
  constructor(private readonly prisma: PrismaService) {}

  async held(market: MarketContext, courierIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (courierIds.length === 0) return new Set();
    const rows = await this.prisma.tx(market).dispatchCourierHold.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        courierId: { in: [...new Set(courierIds)] },
      },
      select: { courierId: true },
    });
    return new Set(rows.map((row) => row.courierId));
  }

  async list(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).dispatchCourierHold.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId },
      orderBy: [{ setAt: 'asc' }, { courierId: 'asc' }],
      take: limit,
      select: { courierId: true, setAt: true },
    });
    return rows.map((row) => ({ courierId: row.courierId, setAt: toInstant(row.setAt) }));
  }

  async set(
    market: MarketContext,
    courierId: Id<'Courier'>,
    held: boolean,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    if (!held) {
      const removed = await tx.dispatchCourierHold.deleteMany({ where: { ...scope, courierId } });
      return removed.count > 0;
    }
    const created = await tx.dispatchCourierHold.createMany({
      data: [{ ...scope, courierId, setBy: by, setAt: toDate(at) }],
      skipDuplicates: true,
    });
    return created.count > 0;
  }
}

/**
 * {@link RoutingUsageRepository} on `dispatch.routing_usage`. The cap is taken by one
 * conditional `UPDATE ... SET elements = elements + n WHERE elements <= cap - n`: under READ
 * COMMITTED a second writer waits for the first and re-checks the condition on the row it
 * committed, so the count never passes the cap. A month's first call inserts the row (a racing
 * insert is skipped, and the update is tried again on the row the other one made).
 */
export class PrismaRoutingUsageRepository implements RoutingUsageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async take(
    market: MarketContext,
    usage: {
      readonly month: string;
      readonly provider: 'google';
      readonly elements: number;
      readonly cap: number;
    },
  ): Promise<boolean> {
    const { month, provider, elements, cap } = usage;
    if (!Number.isSafeInteger(elements) || elements < 1) return false;
    if (!Number.isSafeInteger(cap) || elements > cap) return false;
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId, month, provider };
    const add = () =>
      tx.dispatchRoutingUsage.updateMany({
        where: { ...scope, elements: { lte: cap - elements } },
        data: { elements: { increment: elements } },
      });
    if ((await add()).count === 1) return true;
    const created = await tx.dispatchRoutingUsage.createMany({
      data: [{ ...scope, elements }],
      skipDuplicates: true,
    });
    if (created.count === 1) return true;
    // The row exists: over the cap, or made by a racing first call just now.
    return (await add()).count === 1;
  }

  async used(market: MarketContext, month: string, provider: 'google'): Promise<number> {
    const row = await this.prisma.tx(market).dispatchRoutingUsage.findFirst({
      where: { marketId: market.marketId, tenantId: market.tenantId, month, provider },
      select: { elements: true },
    });
    return row?.elements ?? 0;
  }
}

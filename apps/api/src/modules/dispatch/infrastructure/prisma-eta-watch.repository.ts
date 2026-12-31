import {
  parseId,
  Temporal,
  type CallContext,
  type GeoPoint,
  type Id,
  type MarketContext,
  type MarketId,
} from '@mondapac-drive/shared-kernel';
import type { MetricsRegistry } from '../../../platform/metrics/metrics-registry';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CourierPositions } from '../../tracking/contracts/courier-positions.contract';
import type {
  CourierLocator,
  EtaWatchMetrics,
  EtaWatchRepository,
} from '../application/use-cases/rescue-ports';
import type { Temperature } from '../domain/courier';
import {
  WATCH_STATES,
  type RescueMethod,
  type WatchPhase,
  type WatchRecord,
  type WatchState,
} from '../domain/eta-watch';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface WatchRow {
  readonly deliveryId: string;
  readonly state: string;
  readonly phase: string;
  readonly dueAt: Date;
  readonly predictedAt: Date | null;
  readonly courierId: string | null;
  readonly temperature: string;
  readonly legSeconds: number | null;
  readonly since: Date | null;
  readonly checkedAt: Date;
  readonly notifiedRecipient: boolean;
  readonly notifiedMerchant: boolean;
  readonly shadowCourierId: string | null;
  readonly shadowGainMinutes: number | null;
  readonly shadowAt: Date | null;
  readonly rescueCourierId: string | null;
  readonly rescueMethod: string | null;
  readonly rescueAt: Date | null;
  readonly autoRescues: number;
  readonly closed: boolean;
}

function readRecord(row: WatchRow): WatchRecord {
  return {
    deliveryId: row.deliveryId as Id<'Delivery'>,
    state: row.state as WatchState,
    phase: row.phase as WatchPhase,
    dueAt: toInstant(row.dueAt),
    predictedAt: maybeInstant(row.predictedAt),
    courierId: row.courierId as Id<'Courier'> | null,
    temperature: row.temperature as Temperature,
    legSeconds: row.legSeconds,
    since: maybeInstant(row.since),
    checkedAt: toInstant(row.checkedAt),
    notifiedRecipient: row.notifiedRecipient,
    notifiedMerchant: row.notifiedMerchant,
    shadowRescue:
      row.shadowCourierId === null || row.shadowGainMinutes === null || row.shadowAt === null
        ? null
        : {
            courierId: row.shadowCourierId as Id<'Courier'>,
            gainMinutes: row.shadowGainMinutes,
            at: toInstant(row.shadowAt),
          },
    lastRescue:
      row.rescueCourierId === null || row.rescueMethod === null || row.rescueAt === null
        ? null
        : {
            courierId: row.rescueCourierId as Id<'Courier'>,
            method: row.rescueMethod as RescueMethod,
            at: toInstant(row.rescueAt),
          },
    autoRescues: row.autoRescues,
    closed: row.closed,
  };
}

/** The columns a record writes (everything but the key). */
function columns(record: WatchRecord) {
  return {
    state: record.state,
    phase: record.phase,
    dueAt: toDate(record.dueAt),
    predictedAt: record.predictedAt === null ? null : toDate(record.predictedAt),
    courierId: record.courierId,
    temperature: record.temperature,
    legSeconds: record.legSeconds,
    since: record.since === null ? null : toDate(record.since),
    checkedAt: toDate(record.checkedAt),
    notifiedRecipient: record.notifiedRecipient,
    notifiedMerchant: record.notifiedMerchant,
    shadowCourierId: record.shadowRescue?.courierId ?? null,
    shadowGainMinutes: record.shadowRescue?.gainMinutes ?? null,
    shadowAt: record.shadowRescue === null ? null : toDate(record.shadowRescue.at),
    rescueCourierId: record.lastRescue?.courierId ?? null,
    rescueMethod: record.lastRescue?.method ?? null,
    rescueAt: record.lastRescue === null ? null : toDate(record.lastRescue.at),
    autoRescues: record.autoRescues,
    closed: record.closed,
  };
}

/** The job statuses the watch looks at besides recently collected ones. */
const OPEN_STATUSES = ['OFFERING', 'EXHAUSTED', 'ASSIGNED'];

/** {@link EtaWatchRepository} on `dispatch.eta_watches`, through the unit's guarded client. */
export class PrismaEtaWatchRepository implements EtaWatchRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    deliveryIds: readonly Id<'Delivery'>[],
  ): Promise<ReadonlyMap<string, WatchRecord>> {
    if (deliveryIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).dispatchEtaWatch.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: { in: [...deliveryIds] },
      },
    });
    return new Map(rows.map((row) => [row.deliveryId, readRecord(row)]));
  }

  async save(market: MarketContext, records: readonly WatchRecord[]): Promise<void> {
    const client = this.prisma.tx(market);
    for (const record of records) {
      const values = columns(record);
      await client.dispatchEtaWatch.upsert({
        where: {
          marketId: market.marketId,
          marketId_deliveryId: { marketId: market.marketId, deliveryId: record.deliveryId },
        },
        create: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          deliveryId: record.deliveryId,
          ...values,
        },
        update: values,
      });
    }
  }

  async alerts(market: MarketContext, limit: number): Promise<WatchRecord[]> {
    const rows = await this.prisma.tx(market).dispatchEtaWatch.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        closed: false,
        state: { in: ['at-risk', 'late'] },
      },
      orderBy: [{ dueAt: 'asc' }, { deliveryId: 'asc' }],
      take: limit,
    });
    return rows.map(readRecord);
  }

  async closeUnseen(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).dispatchEtaWatch.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        closed: false,
        checkedAt: { lt: toDate(before) },
      },
      data: {
        closed: true,
        shadowCourierId: null,
        shadowGainMinutes: null,
        shadowAt: null,
      },
    });
    return count;
  }

  async lastCheck(market: MarketContext): Promise<Temporal.Instant | undefined> {
    const found = await this.prisma.tx(market).dispatchEtaWatch.aggregate({
      where: { marketId: market.marketId, tenantId: market.tenantId },
      _max: { checkedAt: true },
    });
    const last = found._max.checkedAt;
    return last === null ? undefined : toInstant(last);
  }

  async watchableJobs(
    market: MarketContext,
    collectedSince: Temporal.Instant,
    limit: number,
  ): Promise<Id<'DispatchJob'>[]> {
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const order = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];
    const select = { id: true, deliveryId: true, temperature: true, createdAt: true } as const;
    const [open, collected] = await Promise.all([
      client.dispatchJob.findMany({
        where: { ...scope, status: { in: OPEN_STATUSES } },
        orderBy: order,
        take: limit,
        select,
      }),
      client.dispatchJob.findMany({
        where: { ...scope, status: 'COLLECTED', createdAt: { gte: toDate(collectedSince) } },
        orderBy: order,
        take: limit * 2,
        select,
      }),
    ]);
    const closed =
      collected.length === 0
        ? new Set<string>()
        : new Set(
            (
              await client.dispatchEtaWatch.findMany({
                where: {
                  ...scope,
                  closed: true,
                  deliveryId: { in: collected.map((job) => job.deliveryId) },
                },
                select: { deliveryId: true },
              })
            ).map((row) => row.deliveryId),
          );
    const rows = [...open, ...collected.filter((job) => !closed.has(job.deliveryId))];
    // Chilled and frozen first (cold-chain guard), then oldest first.
    rows.sort(
      (a, b) =>
        Number(b.temperature !== 'ambient') - Number(a.temperature !== 'ambient') ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return rows.slice(0, limit).map((row) => row.id as Id<'DispatchJob'>);
  }
}

/**
 * {@link CourierLocator} over tracking's `CourierPositions`: the courier's latest fresh position,
 * for a road time inside dispatch only. A position whose id is not a UUIDv7 is none.
 */
export class TrackingCourierLocator implements CourierLocator {
  constructor(private readonly positions: CourierPositions) {}

  async positionOf(context: CallContext, courierId: Id<'Courier'>): Promise<GeoPoint | undefined> {
    if (!parseId<'Courier'>(courierId).ok) return undefined;
    const position = await this.positions.lastKnown(context, courierId);
    return position?.point;
  }
}

/** {@link EtaWatchMetrics} on the platform registry (package 58). */
export class RegistryEtaWatchMetrics implements EtaWatchMetrics {
  private readonly deliveries;
  private readonly rescues;

  constructor(registry: MetricsRegistry) {
    this.deliveries = registry.gauge(
      'drive_dispatch_eta_watch_deliveries',
      'Open deliveries per delay-watch state after the last check',
      ['market', 'state'],
    );
    this.rescues = registry.counter(
      'drive_dispatch_rescues_total',
      'Deliveries moved to another courier by the delay watch or a dispatcher (shadow: chosen only)',
      ['market', 'method'],
    );
  }

  checked(marketId: MarketId, counts: Readonly<Record<WatchState, number>>): void {
    for (const state of WATCH_STATES) {
      this.deliveries.set({ market: marketId, state }, counts[state]);
    }
  }

  rescued(marketId: MarketId, method: 'manual' | 'automatic' | 'shadow'): void {
    this.rescues.inc({ market: marketId, method });
  }
}

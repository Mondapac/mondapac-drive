import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ParcelCustodyRepository } from '../application/ports';
import type { CustodyEntry } from '../domain/custody';
import type { ParcelLabel } from '../domain/parcel-labels';
import type { ScanStage } from '../domain/parcel-scanning';

/** Statuses after which a delivery is no longer the courier's job. */
const FINAL = ['DELIVERED', 'RETURNED', 'CANCELLED'];

/** The most custody entries one read returns. */
const MAX_ENTRIES = 500;

/**
 * {@link ParcelCustodyRepository} on `delivery.parcels` and `delivery.custody_events` (package
 * 93), through the open unit's guarded client. Both tables are append-only.
 */
export class PrismaParcelCustodyRepository implements ParcelCustodyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insertLabels(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    labels: readonly ParcelLabel[],
    entries: readonly CustodyEntry[],
  ): Promise<void> {
    const at = new Date(entries[0]?.at.epochMilliseconds ?? 0);
    await this.prisma.tx(market).deliveryParcel.createMany({
      data: labels.map((label) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        seq: label.seq,
        code: label.code,
        source: label.source,
        createdAt: at,
      })),
    });
    await this.append(market, entries);
  }

  async replaceLabels(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    labels: readonly ParcelLabel[],
    entries: readonly CustodyEntry[],
  ): Promise<void> {
    await this.prisma.tx(market).deliveryParcel.deleteMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
    });
    await this.insertLabels(market, deliveryId, labels, entries);
  }

  async labelledLists(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    upTo: number,
  ): Promise<number> {
    // Every list has exactly one parcel 1: its `labelled` entry counts the list.
    return this.prisma.tx(market).deliveryCustodyEvent.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        step: 'labelled',
        parcelSeq: 1,
      },
      take: upTo,
    });
  }

  async hasScans(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<boolean> {
    const row = await this.prisma.tx(market).deliveryCustodyEvent.findFirst({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId,
        step: { not: 'labelled' },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async labelsOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<ParcelLabel[]> {
    const rows = await this.prisma.tx(market).deliveryParcel.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: { seq: 'asc' },
      take: 50,
    });
    return rows.map((row) => ({
      seq: row.seq,
      code: row.code,
      source: row.source as ParcelLabel['source'],
    }));
  }

  async append(market: MarketContext, entries: readonly CustodyEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.prisma.tx(market).deliveryCustodyEvent.createMany({
      data: entries.map((entry) => ({
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        deliveryId: entry.deliveryId,
        attempt: entry.attempt,
        step: entry.step,
        stage: entry.stage,
        code: entry.code,
        parcelSeq: entry.parcelSeq,
        method: entry.method,
        reason: entry.reason,
        actorKind: entry.actor.kind,
        actorId: entry.actor.id,
        lat: entry.point?.lat ?? null,
        lng: entry.point?.lng ?? null,
        at: new Date(entry.at.epochMilliseconds),
      })),
    });
  }

  async entriesOf(market: MarketContext, deliveryId: Id<'Delivery'>): Promise<CustodyEntry[]> {
    const rows = await this.prisma.tx(market).deliveryCustodyEvent.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: MAX_ENTRIES,
    });
    return rows.reverse().map(entryOf);
  }

  async stageEntries(
    market: MarketContext,
    deliveryId: Id<'Delivery'>,
    stage: ScanStage,
    attempt: number,
  ): Promise<CustodyEntry[]> {
    const rows = await this.prisma.tx(market).deliveryCustodyEvent.findMany({
      where: { marketId: market.marketId, tenantId: market.tenantId, deliveryId, stage, attempt },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
    });
    return rows.map(entryOf);
  }

  async clearPointsBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<number> {
    const client = this.prisma.tx(market);
    const rows = await client.deliveryCustodyEvent.findMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        at: { lt: new Date(before.epochMilliseconds) },
        lat: { not: null },
      },
      select: { id: true },
      take: limit,
    });
    if (rows.length === 0) return 0;
    const done = await client.deliveryCustodyEvent.updateMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: { in: rows.map((row) => row.id) },
      },
      data: { lat: null, lng: null },
    });
    return done.count;
  }

  async otherDeliveryWith(
    market: MarketContext,
    courierId: string,
    code: string,
    except: Id<'Delivery'>,
  ): Promise<number | undefined> {
    const row = await this.prisma.tx(market).deliveryParcel.findFirst({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        code,
        deliveryId: { not: except },
        delivery: { courierId, status: { notIn: FINAL } },
      },
      select: { delivery: { select: { number: true } } },
    });
    const number = row?.delivery.number;
    return number === null || number === undefined ? undefined : Number(number);
  }
}

interface CustodyRow {
  readonly id: string;
  readonly deliveryId: string;
  readonly attempt: number;
  readonly step: string;
  readonly stage: string | null;
  readonly code: string | null;
  readonly parcelSeq: number | null;
  readonly method: string | null;
  readonly reason: string | null;
  readonly actorKind: string;
  readonly actorId: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly at: Date;
}

function entryOf(row: CustodyRow): CustodyEntry {
  return {
    id: row.id as Id<'CustodyEvent'>,
    deliveryId: row.deliveryId as Id<'Delivery'>,
    attempt: row.attempt,
    step: row.step as CustodyEntry['step'],
    stage: row.stage as CustodyEntry['stage'],
    code: row.code,
    parcelSeq: row.parcelSeq,
    method: row.method as CustodyEntry['method'],
    reason: row.reason,
    actor: { kind: row.actorKind as CustodyEntry['actor']['kind'], id: row.actorId },
    point: row.lat === null || row.lng === null ? null : { lat: row.lat, lng: row.lng },
    at: Temporal.Instant.fromEpochMilliseconds(row.at.getTime()),
  };
}

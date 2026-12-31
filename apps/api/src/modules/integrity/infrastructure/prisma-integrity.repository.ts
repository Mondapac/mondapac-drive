import { randomUUID } from 'node:crypto';
import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  CaseListQuery,
  IntegrityRepository,
  Observation,
  ObservationKind,
  PurgeCounts,
} from '../application/ports';
import type { CaseStatus, Decision, IntegrityCase, Signal } from '../domain/case';
import type { SignalKind } from '../domain/signals';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface SignalRow {
  readonly id: string;
  readonly courierAccountId: string;
  readonly kind: string;
  readonly mode: string;
  readonly score: number;
  readonly deliveryId: string | null;
  readonly subject: string;
  readonly evidence: unknown;
  readonly detectedAt: Date;
  readonly caseId: string | null;
}

function signalOf(row: SignalRow): Signal {
  const evidence =
    row.evidence !== null && typeof row.evidence === 'object' && !Array.isArray(row.evidence)
      ? (row.evidence as Record<string, number | string | boolean>)
      : {};
  return {
    id: row.id as Id<'IntegritySignal'>,
    courierId: row.courierAccountId,
    kind: row.kind as SignalKind,
    mode: row.mode as Signal['mode'],
    score: row.score,
    deliveryId: row.deliveryId,
    subject: row.subject,
    evidence,
    detectedAt: toInstant(row.detectedAt),
    caseId: row.caseId as Id<'IntegrityCase'> | null,
  };
}

interface CaseRow {
  readonly id: string;
  readonly courierAccountId: string;
  readonly status: string;
  readonly score: number;
  readonly signalCount: number;
  readonly openedAt: Date;
  readonly lastSignalAt: Date;
  readonly decision: string | null;
  readonly reason: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly photoProofUntil: Date | null;
  readonly version: number;
}

function caseOf(row: CaseRow): IntegrityCase {
  return {
    id: row.id as Id<'IntegrityCase'>,
    courierId: row.courierAccountId,
    status: row.status as CaseStatus,
    score: row.score,
    signalCount: row.signalCount,
    openedAt: toInstant(row.openedAt),
    lastSignalAt: toInstant(row.lastSignalAt),
    decision: row.decision as Decision | null,
    reason: row.reason,
    decidedBy: row.decidedBy,
    decidedAt: maybeInstant(row.decidedAt),
    photoProofUntil: maybeInstant(row.photoProofUntil),
    version: row.version,
  };
}

/** The columns a case changes (everything but its keys, its courier and when it opened). */
function caseChanges(found: IntegrityCase) {
  return {
    status: found.status,
    score: found.score,
    signalCount: found.signalCount,
    lastSignalAt: toDate(found.lastSignalAt),
    decision: found.decision,
    reason: found.reason,
    decidedBy: found.decidedBy,
    decidedAt: maybeDate(found.decidedAt),
    photoProofUntil: maybeDate(found.photoProofUntil),
    version: found.version,
  };
}

/**
 * {@link IntegrityRepository} over `integrity.signals`, `cases` and `observations` (Prisma, no
 * raw SQL). A case is replaced only while it still holds the version read (optimistic: a lost
 * race throws {@link StaleAggregateError}, a subscriber is tried again and a person reads again).
 */
export class PrismaIntegrityRepository implements IntegrityRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async addObservation(market: MarketContext, observation: Observation): Promise<void> {
    await this.prisma.tx(market).integrityObservation.create({
      data: {
        ...this.scope(market),
        id: randomUUID(),
        kind: observation.kind,
        courierAccountId: observation.courierId,
        key: observation.key,
        deliveryId: observation.deliveryId,
        at: toDate(observation.at),
      },
    });
  }

  countObservations(
    market: MarketContext,
    kind: ObservationKind,
    since: Temporal.Instant,
    filter: { readonly courierId?: string; readonly key?: string; readonly deliveryId?: string },
  ): Promise<number> {
    return this.prisma.tx(market).integrityObservation.count({
      where: {
        ...this.scope(market),
        kind,
        at: { gte: toDate(since) },
        ...(filter.courierId === undefined ? {} : { courierAccountId: filter.courierId }),
        ...(filter.key === undefined ? {} : { key: filter.key }),
        ...(filter.deliveryId === undefined ? {} : { deliveryId: filter.deliveryId }),
      },
    });
  }

  async distinctCouriers(
    market: MarketContext,
    kind: ObservationKind,
    key: string,
    since: Temporal.Instant,
  ): Promise<number> {
    const rows = await this.prisma.tx(market).integrityObservation.findMany({
      where: { ...this.scope(market), kind, key, at: { gte: toDate(since) } },
      distinct: ['courierAccountId'],
      select: { courierAccountId: true },
      take: 100,
    });
    return rows.length;
  }

  async distinctKeys(
    market: MarketContext,
    kind: ObservationKind,
    courierId: string,
    since: Temporal.Instant,
  ): Promise<number> {
    const rows = await this.prisma.tx(market).integrityObservation.findMany({
      where: {
        ...this.scope(market),
        kind,
        courierAccountId: courierId,
        key: { not: null },
        at: { gte: toDate(since) },
      },
      distinct: ['key'],
      select: { key: true },
      take: 100,
    });
    return rows.length;
  }

  async signalSince(
    market: MarketContext,
    courierId: string,
    kind: SignalKind,
    subject: string,
    since: Temporal.Instant,
  ): Promise<boolean> {
    const found = await this.prisma.tx(market).integritySignal.findFirst({
      where: {
        ...this.scope(market),
        courierAccountId: courierId,
        kind,
        subject,
        detectedAt: { gte: toDate(since) },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async insertSignal(market: MarketContext, signal: Signal): Promise<void> {
    await this.prisma.tx(market).integritySignal.create({
      data: {
        ...this.scope(market),
        id: signal.id,
        courierAccountId: signal.courierId,
        kind: signal.kind,
        mode: signal.mode,
        score: signal.score,
        deliveryId: signal.deliveryId,
        subject: signal.subject,
        evidence: { ...signal.evidence },
        detectedAt: toDate(signal.detectedAt),
        caseId: signal.caseId,
      },
    });
  }

  async findOpenCase(market: MarketContext, courierId: string): Promise<IntegrityCase | undefined> {
    const row = await this.prisma.tx(market).integrityCase.findFirst({
      where: { ...this.scope(market), courierAccountId: courierId, status: 'open' },
    });
    return row === null ? undefined : caseOf(row);
  }

  async findCase(market: MarketContext, caseId: string): Promise<IntegrityCase | undefined> {
    const row = await this.prisma.tx(market).integrityCase.findFirst({
      where: { ...this.scope(market), id: caseId },
    });
    return row === null ? undefined : caseOf(row);
  }

  async saveCase(
    market: MarketContext,
    found: IntegrityCase,
    expectedVersion: number | undefined,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    if (expectedVersion === undefined) {
      // The partial unique index keeps one open case per courier: a second insert of a race
      // fails, and the subscriber is tried again (then adds to the case the first one opened).
      await tx.integrityCase.create({
        data: {
          ...this.scope(market),
          id: found.id,
          courierAccountId: found.courierId,
          openedAt: toDate(found.openedAt),
          ...caseChanges(found),
        },
      });
      return;
    }
    const updated = await tx.integrityCase.updateMany({
      where: { ...this.scope(market), id: found.id, version: expectedVersion },
      data: caseChanges(found),
    });
    if (updated.count !== 1) throw new StaleAggregateError('integrity.case', found.id);
  }

  async listCases(market: MarketContext, query: CaseListQuery): Promise<IntegrityCase[]> {
    const rows = await this.prisma.tx(market).integrityCase.findMany({
      where: { ...this.scope(market), status: query.status },
      orderBy:
        query.status === 'open'
          ? [{ score: 'desc' }, { lastSignalAt: 'desc' }]
          : [{ decidedAt: 'desc' }],
      take: query.limit,
    });
    return rows.map(caseOf);
  }

  async signalsOfCase(market: MarketContext, caseId: string, limit: number): Promise<Signal[]> {
    const rows = await this.prisma.tx(market).integritySignal.findMany({
      where: { ...this.scope(market), caseId },
      orderBy: { detectedAt: 'desc' },
      take: limit,
    });
    return rows.map(signalOf);
  }

  async shadowSignals(
    market: MarketContext,
    since: Temporal.Instant,
    limit: number,
  ): Promise<Signal[]> {
    const rows = await this.prisma.tx(market).integritySignal.findMany({
      where: { ...this.scope(market), mode: 'shadow', detectedAt: { gte: toDate(since) } },
      orderBy: { detectedAt: 'desc' },
      take: limit,
    });
    return rows.map(signalOf);
  }

  async signalCounts(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<
    { readonly kind: SignalKind; readonly mode: 'shadow' | 'on'; readonly count: number }[]
  > {
    const groups = await this.prisma.tx(market).integritySignal.groupBy({
      by: ['kind', 'mode'],
      where: { ...this.scope(market), detectedAt: { gte: toDate(since) } },
      _count: { _all: true },
    });
    return groups.map((group) => ({
      kind: group.kind as SignalKind,
      mode: group.mode as 'shadow' | 'on',
      count: group._count._all,
    }));
  }

  async photoProofRequired(
    market: MarketContext,
    courierId: string,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const found = await this.prisma.tx(market).integrityCase.findFirst({
      where: {
        ...this.scope(market),
        courierAccountId: courierId,
        photoProofUntil: { gt: toDate(now) },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async purge(
    market: MarketContext,
    before: Temporal.Instant,
    batch: number,
  ): Promise<PurgeCounts> {
    const tx = this.prisma.tx(market);
    const cutoff = toDate(before);
    const scope = this.scope(market);
    // Decided cases decided before the cutoff go with their signals, unless their photo proof
    // still runs past the cutoff (Hassan M3: a purge never lifts a reviewer's decision early).
    const cases = await tx.integrityCase.findMany({
      where: {
        ...scope,
        status: 'decided',
        decidedAt: { lt: cutoff },
        OR: [{ photoProofUntil: null }, { photoProofUntil: { lt: cutoff } }],
      },
      select: { id: true },
      take: batch,
    });
    const caseIds = cases.map((row) => row.id);
    if (caseIds.length > 0) {
      await tx.integritySignal.deleteMany({ where: { ...scope, caseId: { in: caseIds } } });
      await tx.integrityCase.deleteMany({ where: { ...scope, id: { in: caseIds } } });
    }
    // Old signals outside any case (shadow) or of a case still open are kept with the case:
    // only those without a case go by age.
    const signals = await tx.integritySignal.findMany({
      where: { ...scope, caseId: null, detectedAt: { lt: cutoff } },
      select: { id: true },
      take: batch,
    });
    if (signals.length > 0) {
      await tx.integritySignal.deleteMany({
        where: { ...scope, id: { in: signals.map((row) => row.id) } },
      });
    }
    const observations = await tx.integrityObservation.findMany({
      where: { ...scope, at: { lt: cutoff } },
      select: { id: true },
      take: batch,
    });
    if (observations.length > 0) {
      await tx.integrityObservation.deleteMany({
        where: { ...scope, id: { in: observations.map((row) => row.id) } },
      });
    }
    return { signals: signals.length, observations: observations.length, cases: caseIds.length };
  }
}

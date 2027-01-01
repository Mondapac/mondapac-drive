import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  REPORT_INCIDENT_CAP,
  type IncidentFact,
  type IncidentFilter,
  type IncidentRepository,
} from '../application/ports';
import type { Activity, ActivityKind, Evidence, EvidenceKind } from '../domain/evidence';
import type {
  CreditStatus,
  Incident,
  IncidentSource,
  IncidentStatus,
  IncidentType,
  Resolution,
} from '../domain/incident';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

type Row = Prisma.IncidentsIncidentGetPayload<object>;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 'P2002'
  );
}

function incidentOf(row: Row): Incident {
  return {
    id: row.id as Id<'Incident'>,
    type: row.type as IncidentType,
    source: row.source as IncidentSource,
    status: row.status as IncidentStatus,
    summary: row.summary,
    delivery:
      row.deliveryId === null
        ? null
        : {
            deliveryId: row.deliveryId,
            number: row.deliveryNumber,
            merchantId: row.merchantId ?? '',
            sellerName: row.sellerName ?? '',
            courierId: row.courierId,
          },
    reportedBy: row.reportedBy,
    reportedAt: toInstant(row.reportedAt),
    idempotencyKey: row.idempotencyKey,
    dueAt: toInstant(row.dueAt),
    ownerId: row.ownerId,
    resolution: row.resolution as Resolution | null,
    resolutionNote: row.resolutionNote,
    resolvedBy: row.resolvedBy,
    resolvedAt: maybeInstant(row.resolvedAt),
    closedBy: row.closedBy,
    closedAt: maybeInstant(row.closedAt),
    credit:
      row.creditStatus === null
        ? null
        : {
            id: row.creditId!,
            amount: row.creditAmount!,
            currency: row.creditCurrency!,
            status: row.creditStatus as CreditStatus,
            proposedBy: row.creditProposedBy!,
            decidedBy: row.creditDecidedBy,
            decidedAt: maybeInstant(row.creditDecidedAt),
          },
    adjustment:
      row.adjustmentAmount === null
        ? null
        : {
            amount: row.adjustmentAmount,
            entryId: row.adjustmentEntryId!,
            by: row.adjustedBy!,
            at: toInstant(row.adjustedAt!),
          },
    updatedAt: toInstant(row.updatedAt),
    version: row.version,
  };
}

/** The columns an update may change (the grants allow these only). */
function mutable(incident: Incident) {
  const { credit, adjustment } = incident;
  return {
    status: incident.status,
    dueAt: toDate(incident.dueAt),
    ownerId: incident.ownerId,
    resolution: incident.resolution,
    resolutionNote: incident.resolutionNote,
    resolvedBy: incident.resolvedBy,
    resolvedAt: maybeDate(incident.resolvedAt),
    closedBy: incident.closedBy,
    closedAt: maybeDate(incident.closedAt),
    creditAmount: credit?.amount ?? null,
    creditCurrency: credit?.currency ?? null,
    creditStatus: credit?.status ?? null,
    creditId: credit?.id ?? null,
    creditProposedBy: credit?.proposedBy ?? null,
    creditDecidedBy: credit?.decidedBy ?? null,
    creditDecidedAt: maybeDate(credit?.decidedAt ?? null),
    adjustmentAmount: adjustment?.amount ?? null,
    adjustmentEntryId: adjustment?.entryId ?? null,
    adjustedBy: adjustment?.by ?? null,
    adjustedAt: maybeDate(adjustment?.at ?? null),
    updatedAt: toDate(incident.updatedAt),
    version: incident.version,
  };
}

/** {@link IncidentRepository} on the `incidents` schema, through the open unit's guarded client. */
export class PrismaIncidentRepository implements IncidentRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async insert(market: MarketContext, incident: Incident): Promise<boolean> {
    const { delivery } = incident;
    const created = await this.prisma.tx(market).incidentsIncident.createMany({
      data: [
        {
          ...this.scope(market),
          id: incident.id,
          type: incident.type,
          source: incident.source,
          summary: incident.summary,
          deliveryId: delivery?.deliveryId ?? null,
          deliveryNumber: delivery?.number ?? null,
          merchantId: delivery?.merchantId ?? null,
          sellerName: delivery === null ? null : delivery.sellerName.slice(0, 200),
          courierId: delivery?.courierId ?? null,
          reportedBy: incident.reportedBy,
          reportedAt: toDate(incident.reportedAt),
          idempotencyKey: incident.idempotencyKey,
          ...mutable(incident),
        },
      ],
      // The reporter's idempotency key: a racing retry inserts nothing and reads the first.
      skipDuplicates: true,
    });
    return created.count === 1;
  }

  async findById(market: MarketContext, id: Id<'Incident'>) {
    const row = await this.prisma.tx(market).incidentsIncident.findFirst({
      where: { ...this.scope(market), id },
    });
    return row === null ? undefined : incidentOf(row);
  }

  async findByKey(market: MarketContext, reportedBy: string, key: string) {
    const row = await this.prisma.tx(market).incidentsIncident.findFirst({
      where: { ...this.scope(market), reportedBy, idempotencyKey: key },
    });
    return row === null ? undefined : incidentOf(row);
  }

  async update(market: MarketContext, incident: Incident, expectedVersion: number) {
    try {
      const updated = await this.prisma.tx(market).incidentsIncident.updateMany({
        where: { ...this.scope(market), id: incident.id, version: expectedVersion },
        data: mutable(incident),
      });
      return updated.count === 1;
    } catch (error) {
      // Two incidents of one delivery credited at once: the one-live-credit index refuses the
      // second, which answers as a conflict (Hassan L3), never a 500.
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  private where(market: MarketContext, filter: IncidentFilter): Prisma.IncidentsIncidentWhereInput {
    return {
      ...this.scope(market),
      ...(filter.status === undefined ? {} : { status: filter.status }),
      ...(filter.type === undefined ? {} : { type: filter.type }),
      ...(filter.overdueAt === undefined
        ? {}
        : { status: { in: ['open', 'investigating'] }, dueAt: { lt: toDate(filter.overdueAt) } }),
      ...(filter.deliveryId === undefined ? {} : { deliveryId: filter.deliveryId }),
      ...(filter.ownerId === undefined ? {} : { ownerId: filter.ownerId }),
      ...(filter.reportedBy === undefined ? {} : { reportedBy: filter.reportedBy }),
      ...(filter.merchantId === undefined ? {} : { merchantId: filter.merchantId }),
    };
  }

  async list(market: MarketContext, filter: IncidentFilter) {
    const tx = this.prisma.tx(market);
    const where = this.where(market, filter);
    const rows = await tx.incidentsIncident.findMany({
      where,
      orderBy: [{ reportedAt: 'desc' }, { id: 'desc' }],
      skip: filter.skip,
      take: filter.take,
    });
    const total = await tx.incidentsIncident.count({ where });
    return { incidents: rows.map(incidentOf), total };
  }

  async creditHeld(market: MarketContext, deliveryId: string, except: Id<'Incident'>) {
    const held = await this.prisma.tx(market).incidentsIncident.count({
      where: {
        ...this.scope(market),
        deliveryId,
        id: { not: except },
        creditStatus: { in: ['pending', 'approved'] },
      },
    });
    return held > 0;
  }

  async reportedBetween(
    market: MarketContext,
    since: Temporal.Instant,
    until: Temporal.Instant,
  ): Promise<IncidentFact[]> {
    const rows = await this.prisma.tx(market).incidentsIncident.findMany({
      where: { ...this.scope(market), reportedAt: { gte: toDate(since), lt: toDate(until) } },
      orderBy: { reportedAt: 'desc' },
      take: REPORT_INCIDENT_CAP + 1,
      select: {
        type: true,
        sellerName: true,
        courierId: true,
        source: true,
        reportedBy: true,
        status: true,
        resolution: true,
        creditStatus: true,
        creditAmount: true,
        reportedAt: true,
        resolvedAt: true,
        dueAt: true,
      },
    });
    return rows.map((row) => ({
      type: row.type as IncidentType,
      sellerName: row.sellerName,
      courierId: row.courierId ?? (row.source === 'courier' ? row.reportedBy : null),
      status: row.status as IncidentStatus,
      resolution: row.resolution as Resolution | null,
      creditApproved: row.creditStatus === 'approved' ? (row.creditAmount ?? 0n) : 0n,
      reportedAt: toInstant(row.reportedAt),
      resolvedAt: maybeInstant(row.resolvedAt),
      dueAt: toInstant(row.dueAt),
    }));
  }

  async openCounts(market: MarketContext, now: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = { ...this.scope(market), status: { in: ['open', 'investigating'] } };
    const open = await tx.incidentsIncident.count({ where });
    const overdue = await tx.incidentsIncident.count({
      where: { ...where, dueAt: { lt: toDate(now) } },
    });
    return { open, overdue };
  }

  async addEvidence(market: MarketContext, incidentId: string, evidence: readonly Evidence[]) {
    if (evidence.length === 0) return;
    await this.prisma.tx(market).incidentsEvidence.createMany({
      data: evidence.map((item) => ({
        ...this.scope(market),
        id: item.id,
        incidentId,
        kind: item.kind,
        reference: item.reference,
        note: item.note,
        addedBy: item.addedBy,
        addedAt: toDate(item.addedAt),
      })),
    });
  }

  async evidenceOf(market: MarketContext, incidentId: string): Promise<Evidence[]> {
    const rows = await this.prisma.tx(market).incidentsEvidence.findMany({
      where: { ...this.scope(market), incidentId },
      orderBy: [{ addedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as EvidenceKind,
      reference: row.reference,
      note: row.note,
      addedBy: row.addedBy,
      addedAt: toInstant(row.addedAt),
    }));
  }

  async addActivity(market: MarketContext, incidentId: string, activity: readonly Activity[]) {
    if (activity.length === 0) return;
    await this.prisma.tx(market).incidentsActivity.createMany({
      data: activity.map((item) => ({
        ...this.scope(market),
        id: item.id,
        incidentId,
        kind: item.kind,
        actor: item.actor,
        note: item.note,
        data: item.data ?? undefined,
        occurredAt: toDate(item.occurredAt),
      })),
    });
  }

  async activityOf(market: MarketContext, incidentId: string): Promise<Activity[]> {
    const rows = await this.prisma.tx(market).incidentsActivity.findMany({
      where: { ...this.scope(market), incidentId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as ActivityKind,
      actor: row.actor,
      note: row.note,
      data: (row.data ?? null) as Activity['data'],
      occurredAt: toInstant(row.occurredAt),
    }));
  }
}

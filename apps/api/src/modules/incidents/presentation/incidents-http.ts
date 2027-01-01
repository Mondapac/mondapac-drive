import { HttpException } from '@nestjs/common';
import type { Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import type {
  IncidentDetail as Detail,
  IncidentPage,
  IncidentReportResult,
} from '../application/use-cases/view-incidents.use-case';
import type {
  IncidentDetail,
  IncidentList,
  IncidentReport,
  IncidentRow,
  ReporterIncident,
} from '../contracts/http';
import type { Incident } from '../domain/incident';
import type { RateRow } from '../domain/report';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'incident.not-found': 404,
  'incident.delivery-not-found': 404,
  'incident.version-conflict': 409,
  'incident.delivery-credited': 409,
  'incident.wrong-status': 409,
  'incident.credit-pending': 409,
  'incident.already-adjusted': 409,
  'payouts.key-reused': 409,
  'payouts.unknown-courier': 404,
  'validation.failed': 400,
  ...ACCESS_DENIED_STATUS,
});

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

export function answer<T>(
  result: Result<T, { readonly code: string; readonly message?: string }>,
): T {
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
}

const minor = (value: bigint): string => value.toString();
const at = (value: { toString(): string } | null): string | null =>
  value === null ? null : value.toString();

export function rowBody(incident: Incident, overdue: boolean): IncidentRow {
  const { delivery, credit } = incident;
  return {
    id: incident.id,
    type: incident.type,
    source: incident.source,
    status: incident.status,
    summary: incident.summary,
    deliveryId: delivery?.deliveryId ?? null,
    deliveryNumber: delivery?.number ?? null,
    merchantId: delivery?.merchantId ?? null,
    sellerName: delivery?.sellerName ?? null,
    courierId: delivery?.courierId ?? (incident.source === 'courier' ? incident.reportedBy : null),
    reportedBy: incident.reportedBy,
    reportedAt: incident.reportedAt.toString(),
    dueAt: incident.dueAt.toString(),
    overdue,
    ownerId: incident.ownerId,
    resolution: incident.resolution,
    creditStatus: credit?.status ?? null,
    creditAmount: credit === null ? null : minor(credit.amount),
    currency: credit?.currency ?? null,
    version: incident.version,
  };
}

export function listBody(page: IncidentPage): IncidentList {
  return {
    incidents: page.rows.map((row) => rowBody(row.incident, row.overdue)),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    open: page.open,
    overdue: page.overdue,
  };
}

export function detailBody(detail: Detail): IncidentDetail {
  const { incident } = detail;
  const { credit, adjustment } = incident;
  return {
    ...rowBody(incident, detail.overdue),
    resolutionNote: incident.resolutionNote,
    resolvedBy: incident.resolvedBy,
    resolvedAt: at(incident.resolvedAt),
    closedBy: incident.closedBy,
    closedAt: at(incident.closedAt),
    credit:
      credit === null
        ? null
        : {
            amount: minor(credit.amount),
            currency: credit.currency,
            status: credit.status,
            proposedBy: credit.proposedBy,
            decidedBy: credit.decidedBy,
            decidedAt: at(credit.decidedAt),
          },
    adjustment:
      adjustment === null
        ? null
        : {
            amount: minor(adjustment.amount),
            entryId: adjustment.entryId,
            by: adjustment.by,
            at: adjustment.at.toString(),
          },
    evidence: detail.evidence.map((item) => ({
      id: item.id,
      kind: item.kind,
      reference: item.reference,
      note: item.note,
      addedBy: item.addedBy,
      addedAt: item.addedAt.toString(),
    })),
    activity: detail.activity.map((item) => ({
      id: item.id,
      kind: item.kind,
      actor: item.actor,
      note: item.note,
      data: item.data,
      occurredAt: item.occurredAt.toString(),
    })),
    creditable: detail.creditable === null ? null : minor(detail.creditable),
    creditApprovalThreshold: minor(detail.creditApprovalThreshold),
    adjustmentMax: minor(detail.adjustmentMax),
    marketCurrency: detail.currency,
  };
}

const rateBody = (row: RateRow) => ({ ...row, credited: minor(row.credited) });

export function reportBodyOf(result: IncidentReportResult): IncidentReport {
  const { report } = result;
  return {
    from: result.from,
    to: result.to,
    currency: result.currency,
    truncated: result.truncated,
    deliveries: report.deliveries,
    incidents: report.incidents,
    perThousand: report.perThousand,
    credited: minor(report.credited),
    resolved: report.resolved,
    resolvedInTime: report.resolvedInTime,
    medianHoursToResolve: report.medianHoursToResolve,
    byType: report.byType.map(rateBody),
    bySeller: report.bySeller.map(rateBody),
    byCourier: report.byCourier.map(rateBody),
  };
}

/** What the reporter reads: a merchant sees an approved credit, a courier no money. */
export function reporterBody(incident: Incident, withCredit: boolean): ReporterIncident {
  const approved = incident.credit?.status === 'approved' ? incident.credit : null;
  return {
    id: incident.id,
    type: incident.type,
    status: incident.status,
    summary: incident.summary,
    deliveryId: incident.delivery?.deliveryId ?? null,
    reportedAt: incident.reportedAt.toString(),
    dueAt: incident.dueAt.toString(),
    // A courier never learns whether the merchant was credited (Hassan L2).
    resolution: withCredit ? incident.resolution : null,
    ...(withCredit
      ? {
          creditAmount: approved === null ? null : minor(approved.amount),
          currency: approved?.currency ?? null,
        }
      : {}),
  };
}

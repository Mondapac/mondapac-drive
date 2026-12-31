import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COURIER_REPORT,
  INCIDENT_REPORT_VIEW,
  INCIDENT_VIEW,
  MERCHANT_REPORT,
} from '../../contracts/permissions';
import type { Activity, Evidence } from '../../domain/evidence';
import {
  creditableOf,
  isOverdue,
  type Incident,
  type IncidentStatus,
  type IncidentType,
} from '../../domain/incident';
import { incidentReport, type IncidentReport } from '../../domain/report';
import { adminOf, callerOf } from '../callers';
import type { IncidentsDependencies } from '../dependencies';
import { ACCESS_DENIED, INCIDENT_NOT_FOUND, type IncidentsFailure } from '../failure';
import { REPORT_INCIDENT_CAP, type IncidentFilter } from '../ports';

export const MAX_PAGE_SIZE = 100;

export interface ListIncidentsInput {
  readonly status?: IncidentStatus;
  readonly type?: IncidentType;
  readonly overdue?: boolean;
  readonly deliveryId?: string;
  /** `me` is the signed-in admin. */
  readonly owner?: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface IncidentRow {
  readonly incident: Incident;
  readonly overdue: boolean;
}

export interface IncidentPage {
  readonly rows: readonly IncidentRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  /** Open or under investigation, and past due, in the whole Market. */
  readonly open: number;
  readonly overdue: number;
}

/** The Market's incidents, newest first, with filters. Rule `permissions [incidents.incident.view]`. */
export class ListIncidents extends UseCase<ListIncidentsInput, IncidentPage, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.list-incidents',
    rule: { kind: 'permissions', allOf: [INCIDENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ListIncidentsInput,
  ): Promise<Result<IncidentPage, IncidentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const now = this.deps.clock.now();
    const filter: IncidentFilter = {
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.type === undefined ? {} : { type: input.type }),
      ...(input.overdue === true ? { overdueAt: now } : {}),
      ...(input.deliveryId === undefined ? {} : { deliveryId: input.deliveryId }),
      ...(input.owner === undefined ? {} : { ownerId: input.owner === 'me' ? admin : input.owner }),
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
    };
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const { incidents, total } = await this.deps.incidents.list(market, filter);
        const counts = await this.deps.incidents.openCounts(market, now);
        return ok({
          rows: incidents.map((incident) => ({ incident, overdue: isOverdue(incident, now) })),
          total,
          page: input.page,
          pageSize: input.pageSize,
          open: counts.open,
          overdue: counts.overdue,
        });
      },
      { readOnly: true },
    );
  }
}

export interface IncidentDetail {
  readonly incident: Incident;
  readonly overdue: boolean;
  readonly evidence: readonly Evidence[];
  readonly activity: readonly Activity[];
  /**
   * The largest credit this incident may propose now (the Market's cap and billing's room on
   * the delivery), or null when it cannot propose one (no delivery, not under investigation).
   */
  readonly creditable: bigint | null;
  readonly creditApprovalThreshold: bigint;
  readonly adjustmentMax: bigint;
  readonly currency: string;
}

/** One incident with its evidence and timeline. Rule `permissions [incidents.incident.view]`. */
export class ViewIncident extends UseCase<
  { readonly incidentId: Id<'Incident'> },
  IncidentDetail,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.view-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly incidentId: Id<'Incident'> },
  ): Promise<Result<IncidentDetail, IncidentsFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const incident = await this.deps.incidents.findById(market, input.incidentId);
        if (incident === undefined) return err(INCIDENT_NOT_FOUND);
        return ok({
          incident,
          evidence: await this.deps.incidents.evidenceOf(market, incident.id),
          activity: await this.deps.incidents.activityOf(market, incident.id),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { incident } = read.value;
    const { rules } = this.deps.settings.get(market.marketId);
    let creditable: bigint | null = null;
    if (
      incident.status === 'investigating' &&
      incident.delivery !== null &&
      incident.credit?.status !== 'pending'
    ) {
      const room = await this.deps.creditRoom.remainingOn(context, incident.delivery.deliveryId);
      const most = creditableOf(rules, room);
      creditable = most > 0n ? most : null;
    }
    return ok({
      ...read.value,
      overdue: isOverdue(incident, this.deps.clock.now()),
      creditable,
      creditApprovalThreshold: rules.creditApprovalThreshold,
      adjustmentMax: rules.adjustmentMax,
      currency: rules.currency,
    });
  }
}

type OwnInput = {
  readonly incidentId?: Id<'Incident'>;
  readonly page: number;
  readonly pageSize: number;
};
type OwnPage = { readonly incidents: readonly Incident[]; readonly total: number };

/**
 * A courier or a merchant reads what it reported (another reporter's words may name people); a
 * merchant learns of the others through its `delivery.incident.*` webhooks.
 */
async function listOwn(
  deps: IncidentsDependencies,
  context: CallContext,
  population: 'courier' | 'merchant',
  input: OwnInput,
): Promise<Result<OwnPage, IncidentsFailure>> {
  const caller = callerOf(context);
  if (caller?.population !== population) return err(ACCESS_DENIED);
  const { market } = context;
  return deps.unitOfWork.run(
    market,
    async (): Promise<Result<OwnPage, IncidentsFailure>> => {
      if (input.incidentId !== undefined) {
        const incident = await deps.incidents.findById(market, input.incidentId);
        const mine = incident !== undefined && incident.reportedBy === caller.id;
        return mine ? ok({ incidents: [incident], total: 1 }) : err(INCIDENT_NOT_FOUND);
      }
      return ok(
        await deps.incidents.list(market, {
          reportedBy: caller.id,
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
        }),
      );
    },
    { readOnly: true },
  );
}

/** A courier's own reports. Rule `permissions [incidents.courier-report.create]`. */
export class ListCourierIncidents extends UseCase<OwnInput, OwnPage, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.list-courier-incidents',
    rule: { kind: 'permissions', allOf: [COURIER_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OwnInput) {
    return listOwn(this.deps, context, 'courier', input);
  }
}

/** A merchant's incidents. Rule `permissions [incidents.merchant-report.create]`. */
export class ListMerchantIncidents extends UseCase<OwnInput, OwnPage, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.list-merchant-incidents',
    rule: { kind: 'permissions', allOf: [MERCHANT_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OwnInput) {
    return listOwn(this.deps, context, 'merchant', input);
  }
}

/** Report periods, in days ending today in the Market's zone. */
export const REPORT_DAYS = [7, 30, 90] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];

export interface IncidentReportResult {
  readonly report: IncidentReport;
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  /** True when the period held more incidents than one report reads. */
  readonly truncated: boolean;
}

/**
 * Incidents per 1000 deliveries by type, seller and courier for the last 7, 30 or 90 days.
 * Rule `permissions [incidents.report.view]`.
 */
export class ViewIncidentReport extends UseCase<
  { readonly days: ReportDays },
  IncidentReportResult,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.view-report',
    rule: { kind: 'permissions', allOf: [INCIDENT_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly days: ReportDays },
  ): Promise<Result<IncidentReportResult, IncidentsFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { rules, timezone } = this.deps.settings.get(market.marketId);
    const now = this.deps.clock.now();
    const first = now
      .toZonedDateTimeISO(timezone)
      .startOfDay()
      .subtract({ days: input.days - 1 });
    const since = first.toInstant();
    const facts = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.incidents.reportedBetween(market, since, now)),
      { readOnly: true },
    );
    if (!facts.ok) return facts;
    const volumes = await this.deps.volumes.volumes(context, since, now);
    const truncated = facts.value.length > REPORT_INCIDENT_CAP;
    return ok({
      report: incidentReport(facts.value.slice(0, REPORT_INCIDENT_CAP), volumes),
      from: first.toPlainDate().toString(),
      to: now.toZonedDateTimeISO(timezone).toPlainDate().toString(),
      currency: rules.currency,
      truncated,
    });
  }
}

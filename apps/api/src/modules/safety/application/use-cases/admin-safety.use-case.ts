import { err, ok, Temporal } from '@mondapac-drive/shared-kernel';
import type { CallContext, GeoPoint, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SAFETY_RESPOND, SAFETY_VIEW, SAFETY_ZONE_MANAGE } from '../../contracts/permissions';
import {
  alertAcknowledgedAudit,
  alertResolvedAudit,
  alertViewedAudit,
  reportReviewedAudit,
  zoneCreatedAudit,
  zoneEndedAudit,
} from '../../domain/audit-actions';
import {
  acknowledged,
  ACTIVE_ALERT_STATUSES,
  ALERT_KINDS,
  endedZone,
  isActive,
  newZone,
  resolved,
  reviewedReport,
  type Alert,
  type AlertKind,
  type ReportStatus,
  type SafetyReport,
  type SafetyZone,
} from '../../domain/records';
import type { SafetyDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  adminOf,
  ALERT_NOT_FOUND,
  CONFLICT,
  FEATURE_OFF,
  INVALID,
  REPORT_NOT_FOUND,
  refusingBrokenRules,
  ZONE_NOT_FOUND,
  type SafetyFailure,
} from '../failure';
import type { EmergencyContactRecord, SafetySummaryCounts } from '../ports';

// Ops' side of courier safety (package 91): the alert queue (emergencies, missed check-ins, long
// stops), the courier reports, and unsafe zones. Seeing alerts and reports is `safety.alert.view`; the
// emergency contact and the shared position, and every action, are `safety.alert.respond`; zones are
// `safety.zone.manage`. Every action is audited.

export const MAX_LIST_ROWS = 200;

const VIEW_RULE = { kind: 'permissions', allOf: [SAFETY_VIEW.key] } as const;
const RESPOND_RULE = { kind: 'permissions', allOf: [SAFETY_RESPOND.key] } as const;
const ZONE_RULE = { kind: 'permissions', allOf: [SAFETY_ZONE_MANAGE.key] } as const;

/** Badge counts. */
export class ViewSafetySummary extends UseCase<
  Record<string, never>,
  SafetySummaryCounts,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.view-safety-summary',
    rule: VIEW_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<SafetySummaryCounts, SafetyFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const now = this.deps.clock.now();
    const { timeZone } = this.deps.settings.get(market.marketId);
    const dayStart = now.toZonedDateTimeISO(timeZone).startOfDay().toInstant();
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.store.summary(market, now, dayStart)),
      { readOnly: true },
    );
  }
}

export interface ListAlertsInput {
  readonly status: 'active' | 'closed' | 'shadow';
  readonly kind?: string;
}

/** The alerts, newest first, without positions (those are on the detail). */
export class ListSafetyAlerts extends UseCase<ListAlertsInput, readonly Alert[], SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.list-safety-alerts',
    rule: VIEW_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListAlertsInput,
  ): Promise<Result<readonly Alert[], SafetyFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    if (input.kind !== undefined && !(ALERT_KINDS as readonly string[]).includes(input.kind)) {
      return Promise.resolve(err(INVALID('kind is not an alert kind')));
    }
    const statuses =
      input.status === 'active'
        ? ACTIVE_ALERT_STATUSES
        : input.status === 'closed'
          ? (['resolved', 'cancelled'] as const)
          : (['checking', 'open', 'acknowledged', 'resolved', 'cancelled'] as const);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const alerts = await this.deps.store.listAlerts(market, {
          statuses,
          shadow: input.status === 'shadow',
          ...(input.kind === undefined ? {} : { kind: input.kind as AlertKind }),
          limit: MAX_LIST_ROWS,
        });
        return ok(alerts.map((alert) => ({ ...alert, lastPoint: null })));
      },
      { readOnly: true },
    );
  }
}

export interface AlertDetail {
  readonly alert: Alert;
  readonly contact: EmergencyContactRecord | null;
}

/** One alert with the courier's shared position (while active) and emergency contact. */
export class ViewSafetyAlert extends UseCase<
  { readonly alertId: string },
  AlertDetail,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.view-safety-alert',
    rule: RESPOND_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly alertId: string },
  ): Promise<Result<AlertDetail, SafetyFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(market, async () => {
      const stored = await this.deps.store.findAlert(market, input.alertId);
      if (stored === undefined) return err(ALERT_NOT_FOUND);
      // The position is shown only while the alert is active (privacy).
      const alert = isActive(stored) ? stored : { ...stored, lastPoint: null };
      const contact = alert.shadow
        ? undefined
        : await this.deps.store.findContact(market, alert.courierId);
      // Personal data read: audited, flags only.
      await this.deps.audit.record(
        context,
        alertViewedAudit.entry(alert.id as Id, {
          after: {
            courierId: alert.courierId as Id,
            withPosition: alert.lastPoint !== null,
            withContact: contact !== undefined,
          },
        }),
      );
      return ok({ alert, contact: contact ?? null });
    });
  }
}

function changeAlert(
  deps: SafetyDependencies,
  context: CallContext,
  alertId: string,
  change: (alert: Alert, admin: string) => Alert,
  audit: typeof alertAcknowledgedAudit | typeof alertResolvedAudit,
): Promise<Result<Alert, SafetyFailure>> {
  const admin = adminOf(context);
  if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
  const { market } = context;
  return refusingBrokenRules(() =>
    deps.unitOfWork.run(market, async () => {
      const alert = await deps.store.findAlert(market, alertId);
      if (alert === undefined) return err(ALERT_NOT_FOUND);
      const next = change(alert, admin);
      if (!(await deps.store.updateAlert(market, next))) return err(CONFLICT);
      await deps.audit.record(
        context,
        audit.entry(alert.id as Id, {
          after: { kind: alert.kind, courierId: alert.courierId as Id },
        }),
      );
      return ok(next);
    }),
  );
}

/** Someone in ops takes the alert. */
export class AcknowledgeSafetyAlert extends UseCase<
  { readonly alertId: string },
  Alert,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.acknowledge-safety-alert',
    rule: RESPOND_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly alertId: string },
  ): Promise<Result<Alert, SafetyFailure>> {
    const now = this.deps.clock.now();
    return changeAlert(
      this.deps,
      context,
      input.alertId,
      (alert, admin) => acknowledged(alert, admin, now),
      alertAcknowledgedAudit,
    );
  }
}

/** Closes the alert with a note; the shared position is dropped. */
export class ResolveSafetyAlert extends UseCase<
  { readonly alertId: string; readonly note: string },
  Alert,
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.resolve-safety-alert',
    rule: RESPOND_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly alertId: string; readonly note: string },
  ): Promise<Result<Alert, SafetyFailure>> {
    const now = this.deps.clock.now();
    return changeAlert(
      this.deps,
      context,
      input.alertId,
      (alert, admin) => resolved(alert, admin, input.note, now),
      alertResolvedAudit,
    );
  }
}

// ---------------------------------------------------------------------------------------------

/** The courier reports, newest first; `all` for every status. */
export class ListSafetyReports extends UseCase<
  { readonly status: ReportStatus | 'all' },
  readonly SafetyReport[],
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.list-safety-reports',
    rule: VIEW_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly status: ReportStatus | 'all' },
  ): Promise<Result<readonly SafetyReport[], SafetyFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.store.listReports(
            market,
            input.status === 'all' ? null : input.status,
            MAX_LIST_ROWS,
          ),
        ),
      { readOnly: true },
    );
  }
}

export interface ReviewInput {
  readonly reportId: string;
  readonly decision: 'reviewed' | 'dismissed';
  readonly flagPlace: boolean;
  readonly note?: string | null;
}

/** Ops review a report; flagging the place makes later jobs there need a check-in. */
export class ReviewSafetyReport extends UseCase<ReviewInput, SafetyReport, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.review-safety-report',
    rule: RESPOND_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReviewInput,
  ): Promise<Result<SafetyReport, SafetyFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const now = this.deps.clock.now();
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(market, async () => {
        const report = await this.deps.store.findReport(market, input.reportId);
        if (report === undefined) return err(REPORT_NOT_FOUND);
        const next = reviewedReport(report, {
          decision: input.decision,
          flagPlace: input.flagPlace,
          note: input.note ?? null,
          by: admin,
          now,
          flagDays: settings.reports.flagDays,
        });
        if (!(await this.deps.store.updateReport(market, next))) return err(CONFLICT);
        await this.deps.audit.record(
          context,
          reportReviewedAudit.entry(report.id as Id, {
            after: { status: next.status, flagged: next.flaggedUntil !== null },
          }),
        );
        return ok(next);
      }),
    );
  }
}

// ---------------------------------------------------------------------------------------------

/** Zones in force (active) or ended and lapsed ones, newest first. */
export class ListSafetyZones extends UseCase<
  { readonly active: boolean },
  readonly SafetyZone[],
  SafetyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.list-safety-zones',
    rule: VIEW_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly active: boolean },
  ): Promise<Result<readonly SafetyZone[], SafetyFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.store.listZones(market, input.active, now, MAX_LIST_ROWS)),
      { readOnly: true },
    );
  }
}

export interface CreateZoneInput {
  readonly serviceAreaCode?: string | null;
  readonly center?: GeoPoint | null;
  readonly radiusMetres?: number | null;
  readonly reason: string;
  readonly until: string;
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u;

/** An instant with offset, or a local `YYYY-MM-DDTHH:MM` in the Market's zone. */
export function untilOf(value: string, timeZone: string): Temporal.Instant | undefined {
  try {
    return LOCAL.test(value)
      ? Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone).toInstant()
      : Temporal.Instant.from(value);
  } catch {
    return undefined;
  }
}

/**
 * Marks a place unsafe until a time: dispatch holds jobs that pick up or drop off there for a
 * dispatcher (no offers), and couriers in or near it are told. Audited.
 */
export class CreateSafetyZone extends UseCase<CreateZoneInput, SafetyZone, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.create-safety-zone',
    rule: ZONE_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreateZoneInput,
  ): Promise<Result<SafetyZone, SafetyFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.zones.enabled) return Promise.resolve(err(FEATURE_OFF));
    const until = untilOf(input.until, settings.timeZone);
    if (until === undefined) return Promise.resolve(err(INVALID('until must be a time')));
    const now = this.deps.clock.now();
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(market, async () => {
        const zone = newZone({
          id: this.deps.ids.next<'SafetyZone'>(),
          serviceAreaCode: input.serviceAreaCode ?? null,
          center: input.center ?? null,
          radiusMetres: input.radiusMetres ?? null,
          reason: input.reason,
          until,
          by: admin,
          now,
          maxHours: settings.zones.maxHours,
          areas: this.deps.areas(market.marketId),
        });
        await this.deps.store.insertZone(market, zone);
        await this.deps.audit.record(
          context,
          zoneCreatedAudit.entry(zone.id as Id, {
            after: { areaWide: zone.serviceAreaCode !== null, until: zone.until },
          }),
        );
        return ok(zone);
      }),
    );
  }
}

/** Ends a zone early. Audited. */
export class EndSafetyZone extends UseCase<{ readonly zoneId: string }, SafetyZone, SafetyFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'safety.end-safety-zone',
    rule: ZONE_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SafetyDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly zoneId: string },
  ): Promise<Result<SafetyZone, SafetyFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const now = this.deps.clock.now();
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(market, async () => {
        const zone = await this.deps.store.findZone(market, input.zoneId);
        if (zone === undefined) return err(ZONE_NOT_FOUND);
        const next = endedZone(zone, admin, now);
        if (!(await this.deps.store.updateZone(market, next))) return err(CONFLICT);
        await this.deps.audit.record(
          context,
          zoneEndedAudit.entry(zone.id as Id, { after: { endedAt: now } }),
        );
        return ok(next);
      }),
    );
  }
}

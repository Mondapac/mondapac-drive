import {
  err,
  ok,
  type CallContext,
  type Clock,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { REPORT_EXPORT, REPORT_MONEY_VIEW, REPORT_VIEW } from '../../contracts/permissions';
import {
  bookingsByHour,
  byGroup,
  sellerKeyOf,
  courierFigures,
  dailyAreaLines,
  dispatchFigures,
  reasonCounts,
  reportFigures,
  reportPeriod,
  reportReadFrom,
  reportSeries,
  TOP_SELLERS,
  type CourierFigures,
  type DailyAreaLine,
  type DispatchFigures,
  type GroupFigures,
  type ReasonCounts,
  type ReportBucket,
  type ReportFigures,
  type ReportPeriod,
  type ReportRange,
  type ReportRow,
  type ServiceLevel,
} from '../../domain/report';
import { ACCESS_DENIED, TOO_MANY_ROWS, periodRefused, type ReportingFailure } from '../failure';
import {
  REPORT_ROW_CAP,
  type ReportFactStore,
  type ReportSettings,
  type ReportSettingsProvider,
} from '../ports';

export interface ReportQuery {
  readonly range: ReportRange;
  /** Local dates of a custom range, `to` included. */
  readonly from?: Temporal.PlainDate;
  readonly to?: Temporal.PlainDate;
  /** One service area only; absent: every area. */
  readonly serviceAreaCode?: string;
}

export interface Report {
  readonly range: ReportRange;
  readonly serviceAreaCode: string | null;
  readonly serviceAreaCodes: readonly string[];
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: ServiceLevel;
  readonly period: ReportPeriod;
  readonly current: ReportFigures;
  readonly previous: ReportFigures;
  readonly series: readonly ReportBucket[];
  readonly byHour: readonly number[];
  readonly reasons: ReasonCounts;
  readonly areas: readonly GroupFigures[];
  readonly sellers: readonly GroupFigures[];
  readonly dispatch: DispatchFigures;
  readonly couriers: CourierFigures;
  readonly generatedAt: Temporal.Instant;
  /** Whether the caller may see the money figures; when false they are presented as null. */
  readonly money: boolean;
}

export interface ReportExport {
  readonly timezone: string;
  readonly currency: string;
  readonly period: ReportPeriod;
  readonly lines: readonly DailyAreaLine[];
  /** Whether the caller may see the money figures; when false they are presented as null. */
  readonly money: boolean;
}

export interface ViewReportDependencies {
  readonly store: ReportFactStore;
  readonly settings: ReportSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

const isAdmin = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

type Prepared =
  | { readonly ok: false; readonly failure: ReportingFailure }
  | {
      readonly ok: true;
      readonly settings: ReportSettings;
      readonly period: ReportPeriod;
      readonly area: string | undefined;
      readonly now: Temporal.Instant;
    };

function prepare(context: CallContext, query: ReportQuery, deps: ViewReportDependencies): Prepared {
  if (!isAdmin(context)) return { ok: false, failure: ACCESS_DENIED };
  const settings = deps.settings.get(context.market.marketId);
  const now = deps.clock.now();
  const custom =
    query.from !== undefined && query.to !== undefined
      ? { from: query.from, to: query.to }
      : undefined;
  const period = reportPeriod(query.range, now, settings.timezone, custom);
  if (typeof period === 'string') return { ok: false, failure: periodRefused(period) };
  // An area the Market does not have reads as every area: the filter only narrows.
  const area =
    query.serviceAreaCode !== undefined && settings.serviceAreaCodes.includes(query.serviceAreaCode)
      ? query.serviceAreaCode
      : undefined;
  return { ok: true, settings, period, area, now };
}

async function readRows(
  context: CallContext,
  deps: ViewReportDependencies,
  prepared: Extract<Prepared, { ok: true }>,
): Promise<Result<ReportRow[], ReportingFailure>> {
  const since = reportReadFrom(prepared.period, prepared.settings.maxDaysAhead);
  const rows = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(await deps.store.bookedSince(context.market, since, prepared.period.to, prepared.area)),
    { readOnly: true },
  );
  // Never figures from a cut list: a report that would pass the cap is refused instead.
  if (rows.ok && rows.value.length > REPORT_ROW_CAP) return err(TOO_MANY_ROWS);
  return rows;
}

export async function buildReport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
  money: boolean,
): Promise<Result<Report, ReportingFailure>> {
  const prepared = prepare(context, query, deps);
  if (!prepared.ok) return err(prepared.failure);
  const rows = await readRows(context, deps, prepared);
  if (!rows.ok) return rows;
  const { settings, period, area, now } = prepared;
  const level = settings.serviceLevel;
  const zone = settings.timezone;
  return ok({
    range: query.range,
    serviceAreaCode: area ?? null,
    serviceAreaCodes: settings.serviceAreaCodes,
    timezone: zone,
    currency: settings.currency,
    serviceLevel: level,
    period,
    current: reportFigures(rows.value, period.from, period.to, level),
    previous: reportFigures(rows.value, period.previousFrom, period.previousTo, level),
    series: reportSeries(rows.value, period, zone, level),
    byHour: bookingsByHour(rows.value, period, zone),
    reasons: reasonCounts(rows.value, period),
    areas: byGroup(rows.value, period, level, (fact) => fact.serviceAreaCode),
    sellers: byGroup(
      rows.value,
      period,
      level,
      (fact) => sellerKeyOf(fact.sellerName),
      TOP_SELLERS,
      (fact) => fact.sellerName,
    ),
    dispatch: dispatchFigures(rows.value, period),
    couriers: courierFigures(rows.value, period),
    generatedAt: now,
    money,
  });
}

async function buildExport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
  money: boolean,
): Promise<Result<ReportExport, ReportingFailure>> {
  const prepared = prepare(context, query, deps);
  if (!prepared.ok) return err(prepared.failure);
  const rows = await readRows(context, deps, prepared);
  if (!rows.ok) return rows;
  const { settings, period } = prepared;
  return ok({
    timezone: settings.timezone,
    currency: settings.currency,
    period,
    lines: dailyAreaLines(rows.value, period, settings.timezone, settings.serviceLevel),
    money,
  });
}

/**
 * The Market's report for a range (package 71): deliveries, on-time rate, times, failures and
 * cancellations with their reasons, cold-chain breaches, fees and courier pay against the period
 * before; by hour or day, by hour of day, by service area and seller; how dispatch found
 * couriers, and couriers' workload. Rule `permissions [reporting.report.view]`, admins only.
 * Figures only: no recipient, and couriers only as counts. `money` is false: the presentation
 * answers the money figures as null.
 */
export class ViewReport extends UseCase<ReportQuery, Report, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-report',
    rule: { kind: 'permissions', allOf: [REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, query: ReportQuery) {
    return buildReport(context, query, this.deps, false);
  }
}

/**
 * {@link ViewReport} with the money figures. Rule
 * `permissions [reporting.report.view, reporting.money.view]`, admins only.
 */
export class ViewReportWithMoney extends UseCase<ReportQuery, Report, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-report-with-money',
    rule: { kind: 'permissions', allOf: [REPORT_VIEW.key, REPORT_MONEY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, query: ReportQuery) {
    return buildReport(context, query, this.deps, true);
  }
}

/**
 * The report's figures by local day and service area, for the panel's CSV file (package 71).
 * Figures only: no recipient, courier or seller is named. Rule
 * `permissions [reporting.report.export]`, admins only; `money` is false.
 */
export class ExportReport extends UseCase<ReportQuery, ReportExport, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-report',
    rule: { kind: 'permissions', allOf: [REPORT_EXPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, query: ReportQuery) {
    return buildExport(context, query, this.deps, false);
  }
}

/**
 * {@link ExportReport} with the money columns. Rule
 * `permissions [reporting.report.export, reporting.money.view]`, admins only.
 */
export class ExportReportWithMoney extends UseCase<ReportQuery, ReportExport, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.export-report-with-money',
    rule: { kind: 'permissions', allOf: [REPORT_EXPORT.key, REPORT_MONEY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, query: ReportQuery) {
    return buildExport(context, query, this.deps, true);
  }
}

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
  REPORT_SECTIONS,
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
  type ReportSection,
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
  /** Only these parts of the report (package 108); absent: every part. */
  readonly sections?: ReadonlySet<ReportSection>;
}

/** What every report answer has: the period, the KPI figures and the Market's settings. */
export interface ReportHead {
  readonly range: ReportRange;
  readonly serviceAreaCode: string | null;
  readonly serviceAreaCodes: readonly string[];
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: ServiceLevel;
  readonly period: ReportPeriod;
  readonly current: ReportFigures;
  readonly previous: ReportFigures;
  readonly generatedAt: Temporal.Instant;
  /** Whether the caller may see the money figures; when false they are presented as null. */
  readonly money: boolean;
}

/** The parts a page asks for by name, one for each of {@link ReportSection}. */
export interface ReportParts {
  readonly series: readonly ReportBucket[];
  readonly byHour: readonly number[];
  readonly reasons: ReasonCounts;
  readonly areas: readonly GroupFigures[];
  readonly sellers: readonly GroupFigures[];
  readonly dispatch: DispatchFigures;
  readonly couriers: CourierFigures;
}

/** The whole report: every part. */
export type Report = ReportHead & ReportParts;

/** The report a page asked for: the parts it named, the others left out. */
export type SectionedReport = ReportHead & Partial<ReportParts>;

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

type Read = Extract<Prepared, { ok: true }> & { readonly rows: readonly ReportRow[] };

async function readReport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
): Promise<Result<Read, ReportingFailure>> {
  const prepared = prepare(context, query, deps);
  if (!prepared.ok) return err(prepared.failure);
  const rows = await readRows(context, deps, prepared);
  if (!rows.ok) return rows;
  return ok({ ...prepared, rows: rows.value });
}

function headOf(query: ReportQuery, read: Read, money: boolean): ReportHead {
  const { settings, period, area, now, rows } = read;
  const level = settings.serviceLevel;
  return {
    range: query.range,
    serviceAreaCode: area ?? null,
    serviceAreaCodes: settings.serviceAreaCodes,
    timezone: settings.timezone,
    currency: settings.currency,
    serviceLevel: level,
    period,
    current: reportFigures(rows, period.from, period.to, level),
    previous: reportFigures(rows, period.previousFrom, period.previousTo, level),
    generatedAt: now,
    money,
  };
}

/** How each part is counted, by its section name. */
const PARTS: {
  readonly [S in ReportSection]: (read: Read) => ReportParts[SectionKey<S>];
} = {
  series: ({ rows, period, settings }) =>
    reportSeries(rows, period, settings.timezone, settings.serviceLevel),
  'by-hour': ({ rows, period, settings }) => bookingsByHour(rows, period, settings.timezone),
  reasons: ({ rows, period }) => reasonCounts(rows, period),
  areas: ({ rows, period, settings }) =>
    byGroup(rows, period, settings.serviceLevel, (fact) => fact.serviceAreaCode),
  sellers: ({ rows, period, settings }) =>
    byGroup(
      rows,
      period,
      settings.serviceLevel,
      (fact) => sellerKeyOf(fact.sellerName),
      TOP_SELLERS,
      (fact) => fact.sellerName,
    ),
  dispatch: ({ rows, period }) => dispatchFigures(rows, period),
  couriers: ({ rows, period }) => courierFigures(rows, period),
};

/** The field of the answer each section fills. */
type SectionKey<S extends ReportSection> = S extends 'by-hour' ? 'byHour' : S;
const FIELD: { readonly [S in ReportSection]: SectionKey<S> } = {
  series: 'series',
  'by-hour': 'byHour',
  reasons: 'reasons',
  areas: 'areas',
  sellers: 'sellers',
  dispatch: 'dispatch',
  couriers: 'couriers',
};

function partsOf(read: Read, wanted: ReadonlySet<ReportSection>): Partial<ReportParts> {
  const parts: Partial<Record<keyof ReportParts, unknown>> = {};
  for (const section of wanted) parts[FIELD[section]] = PARTS[section](read);
  return parts as Partial<ReportParts>;
}

/** The whole report, every part (the AI summary reads it all). */
export async function buildReport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
  money: boolean,
): Promise<Result<Report, ReportingFailure>> {
  const read = await readReport(context, query, deps);
  if (!read.ok) return read;
  return ok({
    ...headOf(query, read.value, money),
    ...(partsOf(read.value, new Set(REPORT_SECTIONS)) as ReportParts),
  });
}

/** The report with only the parts the query names (every part when it names none). */
export async function buildSectionedReport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
  money: boolean,
): Promise<Result<SectionedReport, ReportingFailure>> {
  const read = await readReport(context, query, deps);
  if (!read.ok) return read;
  return ok({
    ...headOf(query, read.value, money),
    ...partsOf(read.value, query.sections ?? new Set(REPORT_SECTIONS)),
  });
}

async function buildExport(
  context: CallContext,
  query: ReportQuery,
  deps: ViewReportDependencies,
  money: boolean,
): Promise<Result<ReportExport, ReportingFailure>> {
  const read = await readReport(context, query, deps);
  if (!read.ok) return read;
  const { settings, period, rows } = read.value;
  return ok({
    timezone: settings.timezone,
    currency: settings.currency,
    period,
    lines: dailyAreaLines(rows, period, settings.timezone, settings.serviceLevel),
    money,
  });
}

/**
 * The Market's report for a range (package 71): deliveries, on-time rate, times, failures and
 * cancellations with their reasons, cold-chain breaches, fees and courier pay against the period
 * before; by hour or day, by hour of day, by service area and seller; how dispatch found
 * couriers, and couriers' workload; only the parts the query names (each page of the panel's
 * Reports group reads its own, package 108). Rule `permissions [reporting.report.view]`, admins only.
 * Figures only: no recipient, and couriers only as counts. `money` is false: the presentation
 * answers the money figures as null.
 */
export class ViewReport extends UseCase<ReportQuery, SectionedReport, ReportingFailure> {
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
    return buildSectionedReport(context, query, this.deps, false);
  }
}

/**
 * {@link ViewReport} with the money figures. Rule
 * `permissions [reporting.report.view, reporting.money.view]`, admins only.
 */
export class ViewReportWithMoney extends UseCase<ReportQuery, SectionedReport, ReportingFailure> {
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
    return buildSectionedReport(context, query, this.deps, true);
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

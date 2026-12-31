import { Body, Controller, Get, HttpCode, HttpException, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Temporal, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { z } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ExportReport,
  ExportReportWithMoney,
  ViewReport,
  ViewReportWithMoney,
  type ReportExport,
  type ReportQuery,
  type SectionedReport,
} from '../application/use-cases/view-report.use-case';
import {
  ReportSummaryAvailability,
  SummariseReport,
  type ReportSummary,
} from '../application/use-cases/summarise-report.use-case';
import {
  REPORT_RANGES,
  REPORT_SECTIONS,
  parseReportSections,
  type ReportPeriod,
} from '../domain/report';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const reportQuery = z
  .object({
    range: z.enum(REPORT_RANGES).default('7d'),
    from: z.string().regex(DATE).optional(),
    to: z.string().regex(DATE).optional(),
    area: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    money: z.literal('include').optional(),
    // Checked on its own below, with the marketplace's codes.
    sections: z.unknown().optional(),
  })
  .refine(
    (query) => query.range !== 'custom' || (query.from !== undefined && query.to !== undefined),
    {
      path: ['from'],
      message: 'required',
    },
  );

function invalid(path: string, code = 'invalid_value'): HttpException {
  return new HttpException(
    {
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path, code }] },
    },
    400,
  );
}

const plainDate = (text: string | undefined, path: string): Temporal.PlainDate | undefined => {
  if (text === undefined) return undefined;
  try {
    return Temporal.PlainDate.from(text, { overflow: 'reject' });
  } catch {
    throw invalid(path);
  }
};

/** Whether the query asks for the money figures (`money=include`), which need their own key. */
export function wantsMoney(query: unknown): boolean {
  return (query as { readonly money?: unknown } | null)?.money === 'include';
}

/** The money figures of a caller without the money key: null, so nothing is shown or exported. */
const MONEY_HIDDEN = {
  feesMinor: null,
  feePerDeliveryMinor: null,
  courierCostMinor: null,
  courierCostPerDeliveryMinor: null,
  courierCostPercent: null,
} as const;

function figures<F extends object>(value: F, money: boolean) {
  return money ? value : { ...value, ...MONEY_HIDDEN };
}

const group = <G extends { readonly feesMinor: number }>(value: G, money: boolean) =>
  money ? value : { ...value, feesMinor: null };

/** The query, or a 400 naming its first bad field. */
export function parseReportQuery(query: unknown): ReportQuery {
  const parsed = reportQuery.safeParse(query);
  if (!parsed.success) throw invalid(String(parsed.error.issues[0]?.path[0] ?? 'range'));
  const { range, from, to, area } = parsed.data;
  const sections = parseReportSections(parsed.data.sections);
  if (!sections.ok) throw invalid('sections', sections.error);
  const custom = range === 'custom';
  const fromDate = custom ? plainDate(from, 'from') : undefined;
  const toDate = custom ? plainDate(to, 'to') : undefined;
  return {
    range,
    ...(fromDate === undefined ? {} : { from: fromDate }),
    ...(toDate === undefined ? {} : { to: toDate }),
    ...(area === undefined ? {} : { serviceAreaCode: area }),
    ...(sections.value === null ? {} : { sections: sections.value }),
  };
}

const iso = (instant: Temporal.Instant): string => instant.toString();

const presentPeriod = (period: ReportPeriod) => ({
  from: iso(period.from),
  to: iso(period.to),
  previousFrom: iso(period.previousFrom),
  previousTo: iso(period.previousTo),
  bucket: period.bucket,
  firstDay: period.firstDay.toString(),
  lastDay: period.lastDay.toString(),
});

/**
 * The report: instants as ISO strings, dates `YYYY-MM-DD`, money as minor units of `currency`. A
 * part the query did not name is left out of the answer.
 */
export function presentReport(report: SectionedReport) {
  return {
    range: report.range,
    serviceAreaCode: report.serviceAreaCode,
    serviceAreaCodes: report.serviceAreaCodes,
    timezone: report.timezone,
    currency: report.currency,
    serviceLevel: report.serviceLevel,
    period: presentPeriod(report.period),
    money: report.money,
    current: figures(report.current, report.money),
    previous: figures(report.previous, report.money),
    ...(report.series === undefined
      ? {}
      : { series: report.series.map((bucket) => ({ ...bucket, start: iso(bucket.start) })) }),
    ...(report.byHour === undefined ? {} : { byHour: report.byHour }),
    ...(report.reasons === undefined ? {} : { reasons: report.reasons }),
    ...(report.areas === undefined
      ? {}
      : { areas: report.areas.map((row) => group(row, report.money)) }),
    ...(report.sellers === undefined
      ? {}
      : { sellers: report.sellers.map((row) => group(row, report.money)) }),
    ...(report.dispatch === undefined ? {} : { dispatch: report.dispatch }),
    ...(report.couriers === undefined ? {} : { couriers: report.couriers }),
    generatedAt: iso(report.generatedAt),
  };
}

/** The CSV lines: one per local day and service area. */
export function presentExport(answer: ReportExport) {
  return {
    timezone: answer.timezone,
    currency: answer.currency,
    period: presentPeriod(answer.period),
    money: answer.money,
    lines: answer.lines.map((line) => ({
      day: line.day.toString(),
      serviceAreaCode: line.serviceAreaCode,
      ...figures(line.figures, answer.money),
    })),
  };
}

/** The AI summary's refusals: off (the page hides the button) or a failed model call. */
const AI_STATUS: Readonly<Record<string, number>> = { 'ai.not-available': 503, 'ai.failed': 502 };

function answer<T, R>(
  result: Result<T, { readonly code: string }>,
  res: Response,
  present: (value: T) => R,
): R {
  res.setHeader('Cache-Control', 'no-store');
  if (result.ok) return present(result.value);
  const status =
    (ACCESS_DENIED_STATUS as Readonly<Record<string, number>>)[result.error.code] ??
    AI_STATUS[result.error.code] ??
    (result.error.code.startsWith('report.period') ? 400 : 422);
  throw new HttpException({ statusCode: status, code: result.error.code }, status);
}

/**
 * The panel's reports (package 71) for operators and dispatchers (the admin session cookie).
 * Reads: no CSRF token. Figures only: no recipient, and couriers only as counts.
 */
@ApiTags('reporting')
@RoutePopulation('admin')
@Controller('reporting/admin')
export class AdminReportController {
  constructor(
    private readonly viewReport: ViewReport,
    private readonly viewReportWithMoney: ViewReportWithMoney,
    private readonly exportReport: ExportReport,
    private readonly exportReportWithMoney: ExportReportWithMoney,
    private readonly summaryAvailability: ReportSummaryAvailability,
    private readonly summariseReport: SummariseReport,
  ) {}

  @Get('report/ai-summary/status')
  @ReadsSession()
  @ApiOperation({
    summary: "Whether the report's AI summary may be offered now (handoff 84)",
    description: 'False while the capability is off, has no usable model or its cap is full.',
  })
  async summaryStatus(@Call() context: CallContext, @Res({ passthrough: true }) res: Response) {
    return answer(await this.summaryAvailability.execute(context, {}), res, (value) => value);
  }

  @Post('report/ai-summary')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'An AI suggestion: a short summary of the report period (handoff 84)',
    description:
      'The body is the report query (range, from, to, area). Only aggregated counts, rates, ' +
      'minutes and reason codes go to the model: no money, seller, courier or recipient. The ' +
      'answer is a labelled suggestion, never stored, and changes nothing. 503 ai.not-available ' +
      'when the capability is off, has no model or its cap is full; 502 ai.failed on a failure.',
  })
  async summary(
    @Call() context: CallContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.summariseReport.execute(context, parseReportQuery(body ?? {}));
    return answer(result, res, (value: ReportSummary) => ({ ...value, label: 'ai-suggestion' }));
  }

  @Get('report')
  @ReadsSession()
  @ApiOperation({
    summary: "The Market's report for today, 7 or 30 days or custom dates",
    description:
      'Bookings, deliveries, on-time rate, pickup and drop-off minutes, failures and ' +
      'cancellations with their reasons, cold-chain breaches, fees and courier pay against the ' +
      'period before; by hour or day, by hour of day, by service area and seller; dispatch ' +
      "rounds; courier workload. In the Market's time zone; custom dates are local, `to` " +
      'included, at most 92 days. Not cached.',
  })
  @ApiQuery({ name: 'range', required: false, enum: REPORT_RANGES })
  @ApiQuery({ name: 'from', required: false, description: 'YYYY-MM-DD (custom)' })
  @ApiQuery({ name: 'to', required: false, description: 'YYYY-MM-DD (custom)' })
  @ApiQuery({ name: 'area', required: false, description: 'A service area code' })
  @ApiQuery({
    name: 'money',
    required: false,
    enum: ['include'],
    description: 'Also the money figures (needs reporting.money.view); null otherwise',
  })
  @ApiQuery({
    name: 'sections',
    required: false,
    description:
      `Only these parts, a comma list of ${REPORT_SECTIONS.join(', ')}; left out: every part; empty: none. ` +
      'The period and the KPI figures always come.',
  })
  async report(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const useCase = wantsMoney(query) ? this.viewReportWithMoney : this.viewReport;
    const result = await useCase.execute(context, parseReportQuery(query));
    return answer(result, res, presentReport);
  }

  @Get('report/daily')
  @ReadsSession()
  @ApiOperation({
    summary: "The report's figures by local day and service area, for a CSV file",
    description:
      'The same query as the report. One line per day and service area with bookings, ' +
      'deliveries, on-time rate, times, failures, cancellations, cold-chain breaches, fees and ' +
      'courier pay. No person is named. Not cached.',
  })
  @ApiQuery({ name: 'range', required: false, enum: REPORT_RANGES })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'area', required: false })
  @ApiQuery({ name: 'money', required: false, enum: ['include'] })
  async daily(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const useCase = wantsMoney(query) ? this.exportReportWithMoney : this.exportReport;
    const result = await useCase.execute(context, parseReportQuery(query));
    return answer(result, res, presentExport);
  }
}

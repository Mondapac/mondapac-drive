import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REPORT_VIEW } from '../../contracts/permissions';
import {
  acceptedSuggestion,
  OPS_SUMMARY_MAX_CHARS,
  opsSummaryInput,
} from '../../domain/ops-summary';
import { ACCESS_DENIED, type ReportingFailure } from '../failure';
import type { OpsSummaryWriter } from '../ports';
import { buildReport, type ReportQuery, type ViewReportDependencies } from './view-report.use-case';

/** A report summary an AI model wrote: always shown labelled as a suggestion. */
export interface ReportSummary {
  readonly text: string;
  readonly model: string;
  readonly generatedAt: string;
}

export const AI_NOT_AVAILABLE: ReportingFailure = {
  code: 'ai.not-available',
  message: 'The AI summary is not available now; the report works as before',
};
export const AI_FAILED: ReportingFailure = {
  code: 'ai.failed',
  message: 'The AI summary could not be written now; try again later',
};

export interface SummariseReportDependencies extends ViewReportDependencies {
  readonly writer: OpsSummaryWriter;
}

const isAdmin = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/**
 * Whether the report's AI summary may be offered now (handoff 84): the capability is on, the
 * Market's model route is usable and its caps have room. Rule `permissions
 * [reporting.report.view]`, admins only. Off answers false: the panel hides the button.
 */
export class ReportSummaryAvailability extends UseCase<
  Record<string, never>,
  { readonly available: boolean },
  ReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.report-summary-availability',
    rule: { kind: 'permissions', allOf: [REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly writer: OpsSummaryWriter,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly available: boolean }, ReportingFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    return ok({ available: await this.writer.available(context) });
  }
}

/**
 * The AI summary of a report period (handoff 84, capability `reporting.ops-summary`): the report
 * is built as for the page (in its own read-only unit, without money), its allow-listed figures go
 * to the model outside any unit, and the answer is checked (plain text, no link, at most
 * {@link OPS_SUMMARY_MAX_CHARS} characters). On a click only; a suggestion, never stored, and it
 * changes nothing. Off, over budget or failed: a refusal, and the report page works unchanged.
 * Rule `permissions [reporting.report.view]`, admins only.
 */
export class SummariseReport extends UseCase<ReportQuery, ReportSummary, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.summarise-report',
    rule: { kind: 'permissions', allOf: [REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SummariseReportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    query: ReportQuery,
  ): Promise<Result<ReportSummary, ReportingFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    if (!(await this.deps.writer.available(context))) return err(AI_NOT_AVAILABLE);
    const report = await buildReport(context, query, this.deps, false);
    if (!report.ok) return report;
    const answer = await this.deps.writer.write(context, opsSummaryInput(report.value));
    if (!answer.ok) return err(answer.reason === 'not-available' ? AI_NOT_AVAILABLE : AI_FAILED);
    const text = acceptedSuggestion(answer.text, OPS_SUMMARY_MAX_CHARS);
    if (text === null) return err(AI_FAILED);
    return ok({ text, model: answer.model, generatedAt: this.deps.clock.now().toString() });
  }
}

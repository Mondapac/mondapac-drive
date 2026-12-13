import { err, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Id,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STATEMENT_ISSUE, STATEMENT_PREPARE, STATEMENT_VIEW } from '../../contracts/permissions';
import { statementIssuedAudit, statementPreparedAudit } from '../../domain/audit-actions';
import { statementIssuedEvent } from '../../domain/events';
import type { FeeLine } from '../../domain/fee-lines';
import {
  periodBounds,
  periodEndInstant,
  periodEnded,
  type StatementPeriod,
} from '../../domain/periods';
import {
  assertDraft,
  assertPeriodEnded,
  assertVersion,
  issued,
  newDraft,
  refreshed,
  type Reconciliation,
  type Statement,
  type StatementStatus,
  type StatementTotals,
} from '../../domain/statement';
import { adminOf } from '../callers';
import type { BillingDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  refusingBrokenRules,
  STATEMENT_NOT_FOUND,
  type BillingFailure,
} from '../failure';
import {
  boundsOf,
  selectorOf,
  summarise,
  withLiveHeadline,
  withLiveTotals,
  type StatementSummary,
} from '../summary';

/** The most statements the list answers. */
export const MAX_STATEMENT_ROWS = 200;
/** The most lines the lines route answers in one go (for the CSV). */
export const MAX_LINES_ALL = 20_000;
export const DEFAULT_LINE_PAGE_SIZE = 100;
export const MAX_LINE_PAGE_SIZE = 500;

/** A statement with what its detail page shows around it. */
export interface StatementDetail {
  /** A draft carries the totals of the lines it would take now. */
  readonly statement: Statement;
  readonly taxLabel: string;
  readonly totals: StatementTotals;
  readonly reconciliation: Reconciliation;
  /** Whether the period is over, so the statement may be issued. */
  readonly periodEnded: boolean;
}

async function detailOf(
  deps: BillingDependencies,
  market: MarketContext,
  statement: Statement,
  summary?: StatementSummary,
): Promise<StatementDetail> {
  const settings = deps.settings.get(market.marketId);
  const live =
    summary ?? (await summarise(deps.lines, market, selectorOf(statement, settings.timezone)));
  return {
    statement,
    taxLabel: settings.taxLabel,
    totals: live.totals,
    reconciliation: live.reconciliation,
    periodEnded: periodEnded(boundsOf(statement), settings.timezone, deps.clock.now()),
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

export interface ListStatementsInput {
  readonly merchantId?: string;
  readonly status?: StatementStatus;
}

/**
 * The statements of the Market, newest period first, at most 200. A draft's totals are those of
 * the lines it would take now. Rule `permissions [billing.statement.view]`, admins only.
 */
export class ListStatements extends UseCase<
  ListStatementsInput,
  readonly Statement[],
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-statements',
    rule: { kind: 'permissions', allOf: [STATEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListStatementsInput,
  ): Promise<Result<readonly Statement[], BillingFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { timezone } = this.deps.settings.get(market.marketId);
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const stored = await this.deps.statements.list(market, {
          ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
          ...(input.status === undefined ? {} : { status: input.status }),
          limit: MAX_STATEMENT_ROWS,
        });
        const rows: Statement[] = [];
        for (const statement of stored) {
          rows.push(await withLiveHeadline(this.deps.lines, market, statement, timezone));
        }
        return ok(rows);
      },
      { readOnly: true },
    );
  }
}

export interface StatementRef {
  readonly statementId: Id<'Statement'>;
}

/** One statement with its tax lines, reconciliation and credits. Rule `[billing.statement.view]`. */
export class ViewStatement extends UseCase<StatementRef, StatementDetail, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.view-statement',
    rule: { kind: 'permissions', allOf: [STATEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: StatementRef,
  ): Promise<Result<StatementDetail, BillingFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<StatementDetail, BillingFailure>> => {
        const statement = await this.deps.statements.findById(market, input.statementId);
        if (statement === undefined) return err(STATEMENT_NOT_FOUND);
        const { timezone } = this.deps.settings.get(market.marketId);
        const live = await withLiveTotals(this.deps.lines, market, statement, timezone);
        return ok(await detailOf(this.deps, market, live.statement, live.summary));
      },
      { readOnly: true },
    );
  }
}

export interface ListLinesInput extends StatementRef {
  readonly page: number;
  readonly pageSize: number;
  /** Up to {@link MAX_LINES_ALL} lines in one answer, for the CSV. */
  readonly all: boolean;
}

export interface LinePage {
  readonly lines: readonly FeeLine[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/** The lines of a statement, a page at a time or all (up to 20 000). Rule `[billing.statement.view]`. */
export class ListStatementLines extends UseCase<ListLinesInput, LinePage, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-statement-lines',
    rule: { kind: 'permissions', allOf: [STATEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListLinesInput,
  ): Promise<Result<LinePage, BillingFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<LinePage, BillingFailure>> => {
        const statement = await this.deps.statements.findById(market, input.statementId);
        if (statement === undefined) return err(STATEMENT_NOT_FOUND);
        const { timezone } = this.deps.settings.get(market.marketId);
        const pageSize = input.all
          ? MAX_LINES_ALL
          : Math.min(Math.max(Math.trunc(input.pageSize), 1), MAX_LINE_PAGE_SIZE);
        const page = input.all ? 1 : Math.max(Math.trunc(input.page), 1);
        const found = await this.deps.lines.page(market, selectorOf(statement, timezone), {
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        return ok({ lines: found.lines, total: found.total, page, pageSize });
      },
      { readOnly: true },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Prepare and issue

export interface PrepareStatementInput {
  readonly merchantId: string;
  readonly period: StatementPeriod;
  /** The first day: a Monday for a week, the 1st for a month. */
  readonly periodStart: Temporal.PlainDate;
}

/**
 * Creates the draft statement of a merchant's period, or refreshes it (new totals, a new
 * version). A draft takes no line: its totals are those of the open lines that occurred before
 * the period's end. The period may still be running. An issued statement of the period answers
 * `statement.already-issued`; a start that is no Monday (week) or 1st (month),
 * `statement.bad-period`. Audited. Rule `permissions [billing.statement.prepare]`.
 */
export class PrepareStatement extends UseCase<
  PrepareStatementInput,
  StatementDetail,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.prepare-statement',
    rule: { kind: 'permissions', allOf: [STATEMENT_PREPARE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: PrepareStatementInput,
  ): Promise<Result<StatementDetail, BillingFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { statements, lines, audit, ids, clock } = this.deps;
    const settings = this.deps.settings.get(market.marketId);
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<StatementDetail, BillingFailure>> => {
          const bounds = periodBounds(input.period, input.periodStart);
          const existing = await statements.findByPeriod(
            market,
            input.merchantId,
            input.period,
            input.periodStart,
          );
          if (existing !== undefined) assertDraft(existing);
          const selector = {
            kind: 'open',
            merchantId: input.merchantId,
            before: periodEndInstant(bounds, settings.timezone),
            currency: settings.currency,
          } as const;
          const summary = await summarise(lines, market, selector);
          const now = clock.now();
          const checkout = summary.reconciliation;
          let statement: Statement;
          if (existing === undefined) {
            statement = newDraft({
              id: ids.next<'Statement'>(),
              merchantId: input.merchantId,
              bounds,
              currency: settings.currency,
              totals: summary.totals,
              checkout,
              preparedBy: admin,
              preparedAt: now,
            });
            if (!(await statements.insert(market, statement))) return err(CONFLICT);
          } else {
            statement = refreshed(existing, summary.totals, checkout, admin, now);
            if (!(await statements.update(market, statement, existing.version))) {
              return err(CONFLICT);
            }
          }
          await audit.record(
            context,
            statementPreparedAudit.entry(statement.id as Id, {
              after: {
                merchantId: statement.merchantId as Id,
                period: statement.period,
                periodStart: periodStartInstant(statement, settings.timezone),
                lineCount: statement.lineCount,
                version: statement.version,
              },
            }),
          );
          return ok(await detailOf(this.deps, market, statement, summary));
        },
      ),
    );
  }
}

/** The refusal of a draft that was saved by someone else in the meantime. */
const CONFLICT: BillingFailure = Object.freeze({
  code: 'statement.version-conflict',
  message: 'The statement changed meanwhile; read it again',
});

/** A period whose predecessor (same merchant) is over but still a draft cannot be issued yet. */
const EARLIER_DRAFT_OPEN: BillingFailure = Object.freeze({
  code: 'statement.earlier-draft-open',
  message: 'An earlier period of this merchant is still a draft; issue it first',
});

/** Open lines in another currency than the statement's: nothing is issued until they are sorted out. */
const MIXED_CURRENCY: BillingFailure = Object.freeze({
  code: 'statement.mixed-currency',
  message: 'The merchant has open lines in another currency than the statement',
});

function periodStartInstant(statement: Statement, timezone: string): Temporal.Instant {
  return statement.periodStart.toZonedDateTime({ timeZone: timezone }).toInstant();
}

export interface IssueStatementInput extends StatementRef {
  /** The version of the statement the admin read. */
  readonly expectedVersion: number;
}

/**
 * Issues a statement, once its period has ended: in one unit the open lines up to the period's
 * end join the statement, its totals are stored and fixed, the status becomes `issued`, the
 * issue is audited and `billing.statement-issued.v1` is published. `statement.already-issued`
 * for an issued one, `statement.version-conflict` when it changed since the read,
 * `statement.period-open` before the period's end, `statement.earlier-draft-open` while an earlier
 * period of the merchant is over but unissued, `statement.mixed-currency` when an open line in
 * scope is in another currency. Rule `permissions [billing.statement.issue]`
 * (protected), admins only.
 */
export class IssueStatement extends UseCase<IssueStatementInput, StatementDetail, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.issue-statement',
    rule: { kind: 'permissions', allOf: [STATEMENT_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: IssueStatementInput,
  ): Promise<Result<StatementDetail, BillingFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { statements, lines, audit, outbox, clock } = this.deps;
    const settings = this.deps.settings.get(market.marketId);
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<StatementDetail, BillingFailure>> => {
          const draft = await statements.findById(market, input.statementId);
          if (draft === undefined) return err(STATEMENT_NOT_FOUND);
          assertDraft(draft);
          assertVersion(draft, input.expectedVersion);
          const bounds = boundsOf(draft);
          const now = clock.now();
          assertPeriodEnded(periodEnded(bounds, settings.timezone, now));
          // Periods issue in order: an earlier draft of the merchant whose period is over must go first.
          const earlier = await statements.earlierDrafts(
            market,
            draft.merchantId,
            draft.periodStart,
          );
          if (earlier.some((d) => periodEnded(boundsOf(d), settings.timezone, now))) {
            return err(EARLIER_DRAFT_OPEN);
          }
          // Lines in another currency cannot be summed into the statement: refuse, never mix.
          const selector = selectorOf(draft, settings.timezone);
          if ((await lines.otherCurrencyCount(market, selector)) > 0) return err(MIXED_CURRENCY);
          // The open lines join first; the totals are then those of the lines the statement holds.
          await lines.assign(market, selector, draft.id);
          const fixed: Statement = { ...draft, status: 'issued' };
          const summary = await summarise(lines, market, selectorOf(fixed, settings.timezone));
          const statement = issued(draft, summary.totals, summary.reconciliation, admin, now);
          if (!(await statements.update(market, statement, draft.version))) return err(CONFLICT);
          await audit.record(
            context,
            statementIssuedAudit.entry(statement.id as Id, {
              after: {
                merchantId: statement.merchantId as Id,
                period: statement.period,
                periodStart: periodStartInstant(statement, settings.timezone),
                lineCount: statement.lineCount,
                version: statement.version,
              },
            }),
          );
          await outbox.append(context, [
            statementIssuedEvent(statement, now, {
              start: periodStartInstant(statement, settings.timezone),
              end: periodEndInstant(bounds, settings.timezone),
            }),
          ]);
          return ok(await detailOf(this.deps, market, statement, summary));
        },
      ),
    );
  }
}

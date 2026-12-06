import { err, ok, Temporal, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENT_VIEW, STATEMENT_SETTLE } from '../../contracts/permissions';
import { statementCreatedAudit, statementSettledAudit } from '../../domain/audit-actions';
import type { CommissionLine } from '../../domain/commission';
import { AgentsDomainError } from '../../domain/errors';
import { statementApproved, statementPaid } from '../../domain/events';
import { parsePeriod, periodBounds } from '../../domain/periods';
import {
  approve,
  draftStatement,
  markPaid,
  STATEMENT_STATUSES,
  type Statement,
  type StatementStatus,
} from '../../domain/statement';
import { adminOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  idOf,
  notFound,
  pageFrom,
  pageOf,
  refusingBrokenRules,
  type AgentsFailure,
  type Page,
} from '../failure';

/** A statement with its lines. */
export interface StatementWithLines {
  readonly statement: Statement;
  readonly lines: readonly CommissionLine[];
}

/** The most lines one statement shows. */
export const MAX_STATEMENT_LINES = 5000;

/**
 * An admin closes a period (`YYYY-MM`, ended in the Market's zone): every agent's lines on no
 * statement that occurred before the period's end become one statement of that period. Lines
 * that arrive later (a late refund) wait for the next close; an agent whose total would be zero
 * or less gets none. Closing again adds statements only for lines that arrived since. Rule
 * `permissions [agents.statement.settle]` (protected). One audit row per statement.
 */
export class ClosePeriod extends UseCase<
  { readonly period: unknown },
  { readonly created: number },
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.close-period',
    rule: { kind: 'permissions', allOf: [STATEMENT_SETTLE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly period: unknown },
  ): Promise<Result<{ readonly created: number }, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    return refusingBrokenRules(() => {
      const period = parsePeriod(input.period);
      if (period === null)
        throw new AgentsDomainError('validation.failed', 'period must be YYYY-MM');
      const { end } = periodBounds(period, settings.timeZone);
      const now = deps.clock.now();
      if (Temporal.Instant.compare(end, now) > 0) {
        throw new AgentsDomainError('agents.period-open', 'The period has not ended yet');
      }
      return deps.unitOfWork.run<{ readonly created: number }, AgentsFailure>(
        market,
        async () => {
          const open = await deps.commissions.openLinesBefore(market, end);
          let created = 0;
          for (const [agentId, lines] of [...open.entries()].sort(([a], [b]) =>
            a.localeCompare(b),
          )) {
            const statement = draftStatement({
              id: deps.ids.next<'Statement'>(),
              agentId: agentId as never,
              period,
              lines,
              currency: settings.currency,
              byAccountId: admin,
              now,
            });
            if (statement === null) continue;
            await deps.commissions.addStatement(market, statement);
            await deps.commissions.attach(
              market,
              lines.map((line) => line.id),
              statement.id,
            );
            await deps.audit.record(
              context,
              statementCreatedAudit.entry(statement.id, {
                after: {
                  agentId: statement.agentId,
                  total: statement.total,
                  lineCount: statement.lineCount,
                },
              }),
            );
            created += 1;
          }
          return ok({ created });
        },
        { isolation: 'serializable', timeoutMs: 30_000 },
      );
    });
  }
}

export interface SettleInput {
  readonly statementId: string;
  readonly to: Extract<StatementStatus, 'approved' | 'paid'>;
  readonly paymentReference?: unknown;
}

/**
 * An admin approves a statement (accrued -> approved; event `agents.statement-approved.v1`, what
 * a payout system pays from) or records that it was paid (approved -> paid, with the transfer's
 * reference; event `agents.statement-paid.v1`). Rule `permissions [agents.statement.settle]`
 * (protected). Audited.
 */
export class SettleStatement extends UseCase<SettleInput, Statement, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.settle-statement',
    rule: { kind: 'permissions', allOf: [STATEMENT_SETTLE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SettleInput,
  ): Promise<Result<Statement, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const statementId = idOf<'Statement'>(input.statementId, 'statementId');
      return deps.unitOfWork.run<Statement, AgentsFailure>(market, async () => {
        const statement = await deps.commissions.findStatement(market, statementId);
        if (statement === null) return err(notFound('statement'));
        const now = deps.clock.now();
        const next =
          input.to === 'approved'
            ? approve(statement, admin, now)
            : markPaid(statement, input.paymentReference, admin, now);
        await deps.commissions.saveStatement(market, next, statement.version);
        const event = input.to === 'approved' ? statementApproved : statementPaid;
        await deps.outbox.append(context, [
          event.record({
            aggregateId: statement.id,
            aggregateVersion: next.version,
            occurredAt: now,
            payload: { statementId: statement.id, agentId: statement.agentId },
          }),
        ]);
        await deps.audit.record(
          context,
          statementSettledAudit.entry(statement.id, {
            before: { status: statement.status },
            after: { status: next.status, agentId: statement.agentId, total: statement.total },
          }),
        );
        return ok(next);
      });
    });
  }
}

export interface ListStatementsInput {
  readonly agentId?: unknown;
  readonly status?: unknown;
  readonly period?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/** Reads a statement page with the filters checked, in a read-only unit. */
export function readStatements(
  deps: AgentsDependencies,
  context: CallContext,
  input: ListStatementsInput,
  ownAgentId: string | null,
): Promise<Result<Page<Statement>, AgentsFailure>> {
  const { market } = context;
  return refusingBrokenRules(() => {
    const page = pageOf(input);
    const agentId =
      ownAgentId ?? (input.agentId === undefined ? undefined : idOf(input.agentId, 'agentId'));
    const status = input.status ?? undefined;
    if (status !== undefined && !(STATEMENT_STATUSES as readonly unknown[]).includes(status)) {
      throw new AgentsDomainError('validation.failed', 'status is not a statement status');
    }
    const period = input.period === undefined ? undefined : parsePeriod(input.period);
    if (period === null) throw new AgentsDomainError('validation.failed', 'period must be YYYY-MM');
    return deps.unitOfWork.run(
      market,
      async () => {
        const rows = await deps.commissions.statements(market, {
          ...(agentId === undefined ? {} : { agentId }),
          ...(status === undefined ? {} : { status: status as StatementStatus }),
          ...(period === undefined ? {} : { period }),
          ...(page.after === undefined ? {} : { after: page.after }),
          limit: page.limit + 1,
        });
        return ok(pageFrom(rows, page.limit, (row) => row));
      },
      { readOnly: true },
    );
  });
}

/** Reads one statement with its lines; `ownAgentId` limits it to that agent's own. */
export function readStatement(
  deps: AgentsDependencies,
  context: CallContext,
  statementId: unknown,
  ownAgentId: string | null,
): Promise<Result<StatementWithLines, AgentsFailure>> {
  const { market } = context;
  return refusingBrokenRules(() => {
    const id = idOf<'Statement'>(statementId, 'statementId');
    return deps.unitOfWork.run<StatementWithLines, AgentsFailure>(
      market,
      async () => {
        const statement = await deps.commissions.findStatement(market, id);
        if (statement === null || (ownAgentId !== null && statement.agentId !== ownAgentId)) {
          return err(notFound('statement'));
        }
        const lines = await deps.commissions.lines(market, {
          statementId: statement.id,
          limit: MAX_STATEMENT_LINES,
        });
        return ok({ statement, lines });
      },
      { readOnly: true },
    );
  });
}

/** Statements, newest first, by agent, status or period. Rule `permissions [agents.agent.view]`. */
export class ListStatements extends UseCase<ListStatementsInput, Page<Statement>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.list-statements',
    rule: { kind: 'permissions', allOf: [AGENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListStatementsInput,
  ): Promise<Result<Page<Statement>, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    return readStatements(this.deps, context, input, null);
  }
}

/** One statement with its lines. Rule `permissions [agents.agent.view]`. */
export class GetStatement extends UseCase<
  { readonly statementId: string },
  StatementWithLines,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.get-statement',
    rule: { kind: 'permissions', allOf: [AGENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly statementId: string },
  ): Promise<Result<StatementWithLines, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    return readStatement(this.deps, context, input.statementId, null);
  }
}

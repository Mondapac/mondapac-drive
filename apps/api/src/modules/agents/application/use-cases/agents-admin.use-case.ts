import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENT_MANAGE, AGENT_VIEW, RATE_SET } from '../../contracts/permissions';
import { AGENT_STATUSES, changeStatus, type AgentStatus } from '../../domain/agent';
import { agentStatusChangedAudit, rateSetAudit } from '../../domain/audit-actions';
import { AgentsDomainError } from '../../domain/errors';
import { agentStatusChanged, rateSet } from '../../domain/events';
import { isTodayOrLater, parseDayOrInstant } from '../../domain/periods';
import { checkRate, rateAt, sortedHistory, type RateChange } from '../../domain/rates';
import { viewOf, type ReferralView } from '../../domain/referral';
import type { Statement } from '../../domain/statement';
import { adminOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  idOf,
  notFound,
  pageOf,
  refusingBrokenRules,
  type AgentsFailure,
  type Page,
} from '../failure';
import { overviewsOf, type AgentOverview } from '../overview';

export interface ListAgentsInput {
  readonly status?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/**
 * The agents, newest first, with rate, drivers and this month's accrual, and their names and
 * addresses when the admin may also see agent accounts (`identity.agent-account.view`). Rule
 * `permissions [agents.agent.view]`.
 */
export class ListAgents extends UseCase<ListAgentsInput, Page<AgentOverview>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.list-agents',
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
    input: ListAgentsInput,
  ): Promise<Result<Page<AgentOverview>, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(async () => {
      const page = pageOf(input);
      const status = input.status ?? undefined;
      if (status !== undefined && !(AGENT_STATUSES as readonly unknown[]).includes(status)) {
        throw new AgentsDomainError('validation.failed', 'status is not an agent status');
      }
      const now = deps.clock.now();
      const read = await deps.unitOfWork.run(
        market,
        async () => {
          const rows = await deps.agents.list(market, {
            ...(status === undefined ? {} : { status: status as AgentStatus }),
            ...(page.after === undefined ? {} : { after: page.after }),
            limit: page.limit + 1,
          });
          const shown = rows.slice(0, page.limit);
          return ok({ rows, shown });
        },
        { readOnly: true },
      );
      if (!read.ok) return read;
      const { rows, shown } = read.value;
      const names = await deps.accounts.describe(
        context,
        shown.map((agent) => agent.accountId),
      );
      const overviews = await deps.unitOfWork.run(
        market,
        async () => ok(await overviewsOf(deps, context, shown, now, names)),
        { readOnly: true },
      );
      if (!overviews.ok) return overviews;
      return ok({
        items: overviews.value,
        nextCursor: rows.length > page.limit ? (shown[shown.length - 1]?.id ?? null) : null,
      });
    });
  }
}

/** An agent's overview with its rate history, referrals and recent statements. */
export interface AgentDetail extends AgentOverview {
  readonly referrals: readonly ReferralView[];
  readonly statements: readonly Statement[];
}

async function detailOf(
  deps: AgentsDependencies,
  context: CallContext,
  agentId: string,
): Promise<Result<AgentDetail, AgentsFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.agents.findById(market, idOf<'Agent'>(agentId, 'agentId'))),
    { readOnly: true },
  );
  if (!found.ok) return found;
  const agent = found.value;
  if (agent === null) return err(notFound('agent'));
  const names = await deps.accounts.describe(context, [agent.accountId]);
  return deps.unitOfWork.run<AgentDetail, AgentsFailure>(
    market,
    async () => {
      const [overview] = await overviewsOf(deps, context, [agent], now, names);
      const referrals = await deps.referrals.list(market, { agentId: agent.id, limit: 100 });
      const statements = await deps.commissions.statements(market, {
        agentId: agent.id,
        limit: 24,
      });
      const active = referrals.filter((r) => r.endedAt === null);
      const ended = referrals.filter((r) => r.endedAt !== null);
      return ok({
        ...overview!,
        referrals: [...active, ...ended].map((referral) => viewOf(referral, now)),
        statements,
      });
    },
    { readOnly: true },
  );
}

/** One agent in full. Rule `permissions [agents.agent.view]`. */
export class GetAgent extends UseCase<{ readonly agentId: string }, AgentDetail, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.get-agent',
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
    input: { readonly agentId: string },
  ): Promise<Result<AgentDetail, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    return refusingBrokenRules(() => detailOf(this.deps, context, input.agentId));
  }
}

export interface SetRateInput {
  readonly agentId: string;
  readonly rateBps: unknown;
  readonly effectiveFrom?: unknown;
}

/**
 * An admin sets an agent's rate from an instant not in the past (absent: now; a calendar day:
 * its start in the Market's zone, today meaning now). Commission lines already made keep their
 * rate; sales that occurred before `effectiveFrom` keep the old one even if they arrive later.
 * Rule `permissions [agents.rate.set]` (protected). Audited; event `agents.rate-set.v1`.
 */
export class SetRate extends UseCase<SetRateInput, AgentDetail, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.set-rate',
    rule: { kind: 'permissions', allOf: [RATE_SET.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SetRateInput,
  ): Promise<Result<AgentDetail, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    return refusingBrokenRules(async () => {
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      const rateBps = checkRate(input.rateBps, settings.maxRateBps);
      const now = deps.clock.now();
      let effectiveFrom = now;
      if (input.effectiveFrom !== undefined && input.effectiveFrom !== null) {
        const given = parseDayOrInstant(input.effectiveFrom, settings.timeZone, 'effectiveFrom');
        if (!isTodayOrLater(given, now, settings.timeZone)) {
          throw new AgentsDomainError('validation.failed', 'effectiveFrom must not be in the past');
        }
        // Today (or any instant already passed) means now: a change never reaches back.
        effectiveFrom = given.epochNanoseconds > now.epochNanoseconds ? given : now;
      }
      const written = await deps.unitOfWork.run<null, AgentsFailure>(market, async () => {
        const agent = await deps.agents.findById(market, agentId);
        if (agent === null) return err(notFound('agent'));
        const history = (await deps.agents.ratesOf(market, [agent.id])).get(agent.id) ?? [];
        const before = rateAt(sortedHistory(history), now)?.rateBps;
        const rate: RateChange = {
          id: deps.ids.next<'AgentRate'>(),
          agentId: agent.id,
          rateBps,
          effectiveFrom,
          setAt: now,
          setByAccountId: admin,
        };
        await deps.agents.addRate(market, rate);
        await deps.outbox.append(context, [
          rateSet.record({
            aggregateId: rate.id,
            aggregateVersion: 1,
            occurredAt: now,
            payload: { rateId: rate.id, agentId: agent.id, rateBps, effectiveFrom },
          }),
        ]);
        await deps.audit.record(
          context,
          rateSetAudit.entry(agent.id, {
            before: { rateBps: before ?? null },
            after: { rateId: rate.id, rateBps, effectiveFrom },
          }),
        );
        return ok(null);
      });
      if (!written.ok) return written;
      return detailOf(deps, context, agentId);
    });
  }
}

export interface ChangeStatusInput {
  readonly agentId: string;
  readonly to: AgentStatus;
}

/**
 * An admin suspends or reinstates an agent. A suspended agent can only read `GET /agents/me`;
 * its referrals keep accruing until an admin ends them. Rule `permissions
 * [agents.agent.manage]`. Audited; event `agents.agent-status-changed.v1`.
 */
export class ChangeAgentStatus extends UseCase<ChangeStatusInput, AgentDetail, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.change-agent-status',
    rule: { kind: 'permissions', allOf: [AGENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ChangeStatusInput,
  ): Promise<Result<AgentDetail, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(async () => {
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      const written = await deps.unitOfWork.run<null, AgentsFailure>(market, async () => {
        const agent = await deps.agents.findById(market, agentId);
        if (agent === null) return err(notFound('agent'));
        const now = deps.clock.now();
        const changed = changeStatus(agent, input.to, now);
        await deps.agents.save(market, changed, agent.version);
        await deps.outbox.append(context, [
          agentStatusChanged.record({
            aggregateId: agent.id,
            aggregateVersion: changed.version,
            occurredAt: now,
            payload: { agentId: agent.id, status: changed.status },
          }),
        ]);
        await deps.audit.record(
          context,
          agentStatusChangedAudit.entry(agent.id, {
            before: { status: agent.status },
            after: { status: changed.status },
          }),
        );
        return ok(null);
      });
      if (!written.ok) return written;
      return detailOf(deps, context, agentId);
    });
  }
}

export type { AgentOverview } from '../overview';

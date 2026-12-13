import {
  addMoney,
  err,
  money,
  ok,
  type CallContext,
  type Money,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ME_VIEW } from '../../contracts/permissions';
import { payoutAccountStatus, type Agent, type PayoutAccountStatus } from '../../domain/agent';
import type { CommissionLine } from '../../domain/commission';
import { AgentsDomainError } from '../../domain/errors';
import { parsePeriod, periodBounds, periodOf, periodsBetween } from '../../domain/periods';
import { viewOf, type ReferralView } from '../../domain/referral';
import type { Statement } from '../../domain/statement';
import { agentAccountOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  idOf,
  pageFrom,
  pageOf,
  refusingBrokenRules,
  type AgentsFailure,
  type Page,
} from '../failure';
import { overviewsOf, type AgentOverview } from '../overview';
import {
  readStatement,
  readStatements,
  type ListStatementsInput,
  type StatementWithLines,
} from './statements.use-case';

const NOT_JOINED: AgentsFailure = Object.freeze({
  code: 'agents.not-joined',
  message: 'This account is not an agent yet: redeem a code',
});
const SUSPENDED: AgentsFailure = Object.freeze({
  code: 'agents.suspended',
  message: 'This agent is suspended',
});

/**
 * The calling agent, from its session's account (never a path or a body). A suspended agent is
 * refused unless `allowSuspended`.
 */
export async function ownAgent(
  deps: AgentsDependencies,
  context: CallContext,
  allowSuspended = false,
): Promise<Result<Agent, AgentsFailure>> {
  const accountId = agentAccountOf(context);
  if (accountId === null) return err(ACCESS_DENIED);
  const { market } = context;
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.agents.findByAccount(market, accountId)),
    { readOnly: true },
  );
  if (!found.ok) return found;
  if (found.value === null) return err(NOT_JOINED);
  if (found.value.status !== 'active' && !allowSuspended) return err(SUSPENDED);
  return ok(found.value);
}

/** The agent's own rate (and a change already set), drivers and this month's accrual. */
export class MyAgent extends UseCase<Record<string, never>, AgentOverview, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-agent',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<AgentOverview, AgentsFailure>> {
    const agent = await ownAgent(this.deps, context, true);
    if (!agent.ok) return agent;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(
      context.market,
      async () => {
        const [overview] = await overviewsOf(this.deps, context, [agent.value], now, new Map());
        return ok(overview!);
      },
      { readOnly: true },
    );
  }
}

/** The agent's own referrals, active first (an agent has few: all of them, at most 500). */
export class MyDrivers extends UseCase<
  { readonly active?: unknown },
  readonly ReferralView[],
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-drivers',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly active?: unknown },
  ): Promise<Result<readonly ReferralView[], AgentsFailure>> {
    if (input.active !== undefined && typeof input.active !== 'boolean') {
      return err({ code: 'validation.failed', message: 'active must be true or false' });
    }
    const agent = await ownAgent(this.deps, context);
    if (!agent.ok) return agent;
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const rows = await this.deps.referrals.list(market, {
          agentId: agent.value.id,
          ...(input.active === undefined ? {} : { active: input.active as boolean }),
          limit: 500,
        });
        const now = this.deps.clock.now();
        return ok(
          [
            ...rows.filter((row) => row.endedAt === null),
            ...rows.filter((row) => row.endedAt !== null),
          ].map((row) => viewOf(row, now)),
        );
      },
      { readOnly: true },
    );
  }
}

/** One month of an agent's earnings. */
export interface EarningsPeriod {
  readonly period: string;
  readonly driverEarnings: Money;
  readonly commission: Money;
  readonly lineCount: number;
}

/** The longest span of `GET /agents/me/earnings`, in months. */
export const MAX_EARNINGS_MONTHS = 24;
/** The most lines one earnings read sums; past it the answer is refused, not wrong. */
const MAX_EARNINGS_LINES = 20_000;

/**
 * The agent's earnings per month from `from` to `to` (`YYYY-MM`, at most 24 months, by when the
 * deliveries were made in the Market's zone), oldest first, zeros included.
 */
export class MyEarnings extends UseCase<
  { readonly from: unknown; readonly to: unknown },
  readonly EarningsPeriod[],
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-earnings',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly from: unknown; readonly to: unknown },
  ): Promise<Result<readonly EarningsPeriod[], AgentsFailure>> {
    const agent = await ownAgent(this.deps, context);
    if (!agent.ok) return agent;
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    return refusingBrokenRules(() => {
      const now = this.deps.clock.now();
      const to = input.to === undefined ? periodOf(now, settings.timeZone) : parsePeriod(input.to);
      const from = input.from === undefined ? to : parsePeriod(input.from);
      if (from === null || to === null) {
        throw new AgentsDomainError('validation.failed', 'from and to must be YYYY-MM');
      }
      const periods = from <= to ? periodsBetween(from, to) : [];
      if (periods.length === 0 || periods.length > MAX_EARNINGS_MONTHS) {
        throw new AgentsDomainError(
          'validation.failed',
          `from must not be after to, and the span at most ${MAX_EARNINGS_MONTHS} months`,
        );
      }
      const start = periodBounds(periods[0]!, settings.timeZone).start;
      const end = periodBounds(periods[periods.length - 1]!, settings.timeZone).end;
      return this.deps.unitOfWork.run<readonly EarningsPeriod[], AgentsFailure>(
        market,
        async () => {
          const lines = await this.deps.commissions.lines(market, {
            agentId: agent.value.id,
            from: start,
            before: end,
            limit: MAX_EARNINGS_LINES + 1,
          });
          if (lines.length > MAX_EARNINGS_LINES) {
            return err({ code: 'agents.too-many-lines', message: 'Ask for fewer months' });
          }
          const zero = money(0n, settings.currency);
          const sums = new Map(
            periods.map((period) => [
              period as string,
              { period, driverEarnings: zero, commission: zero, lineCount: 0 },
            ]),
          );
          for (const line of lines) {
            const entry = sums.get(periodOf(line.occurredAt, settings.timeZone));
            if (entry === undefined) continue;
            entry.driverEarnings = addMoney(entry.driverEarnings, line.driverEarning);
            entry.commission = addMoney(entry.commission, line.commission);
            entry.lineCount += 1;
          }
          return ok([...sums.values()]);
        },
        { readOnly: true },
      );
    });
  }
}

/** The agent's own statements, newest first. */
export class MyStatements extends UseCase<ListStatementsInput, Page<Statement>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-statements',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ListStatementsInput,
  ): Promise<Result<Page<Statement>, AgentsFailure>> {
    const agent = await ownAgent(this.deps, context);
    if (!agent.ok) return agent;
    return readStatements(this.deps, context, input, agent.value.id);
  }
}

/** One of the agent's own statements with its lines; another's answers not found. */
export class MyStatement extends UseCase<
  { readonly statementId: string },
  StatementWithLines,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-statement',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly statementId: string },
  ): Promise<Result<StatementWithLines, AgentsFailure>> {
    const agent = await ownAgent(this.deps, context);
    if (!agent.ok) return agent;
    return readStatement(this.deps, context, input.statementId, agent.value.id);
  }
}

export interface MyLinesInput {
  readonly statementId?: unknown;
  readonly unbilled?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/** The agent's own commission lines, newest first: of a statement, or not billed yet. */
export class MyLines extends UseCase<MyLinesInput, Page<CommissionLine>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-lines',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MyLinesInput,
  ): Promise<Result<Page<CommissionLine>, AgentsFailure>> {
    const agent = await ownAgent(this.deps, context);
    if (!agent.ok) return agent;
    const { market } = context;
    return refusingBrokenRules(() => {
      const page = pageOf(input);
      const statementId =
        input.statementId === undefined ? undefined : idOf(input.statementId, 'statementId');
      if (input.unbilled !== undefined && typeof input.unbilled !== 'boolean') {
        throw new AgentsDomainError('validation.failed', 'unbilled must be true or false');
      }
      return this.deps.unitOfWork.run(
        market,
        async () => {
          const rows = await this.deps.commissions.lines(market, {
            agentId: agent.value.id,
            ...(statementId === undefined ? {} : { statementId }),
            ...(input.unbilled === true ? { unbilled: true } : {}),
            ...(page.after === undefined ? {} : { after: page.after }),
            limit: page.limit + 1,
          });
          return ok(pageFrom(rows, page.limit, (row) => row));
        },
        { readOnly: true },
      );
    });
  }
}

/** Stripe's onboarding link answered to the agent. */
export interface OnboardingLink {
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
}

const PAYOUTS_DISABLED: AgentsFailure = Object.freeze({
  code: 'agents.payouts-disabled',
  message: 'Payouts are not set up on this server',
});

/**
 * The agent's Stripe Connect account: none, pending (onboarding not finished) or ready. While
 * pending, Stripe is asked again and a change is saved. Rule `permissions [agents.me.view]`.
 */
export class MyPayoutAccount extends UseCase<
  Record<string, never>,
  { readonly status: PayoutAccountStatus },
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-payout-account',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly status: PayoutAccountStatus }, AgentsFailure>> {
    const deps = this.deps;
    const found = await ownAgent(deps, context, true);
    if (!found.ok) return found;
    const agent = found.value;
    if (agent.payoutAccountId === null || agent.payoutReady || !deps.gateway.enabled) {
      return ok({ status: payoutAccountStatus(agent) });
    }
    const ready = await deps.gateway.accountReady(agent.payoutAccountId);
    if (!ready.ok || !ready.value) return ok({ status: payoutAccountStatus(agent) });
    return refusingBrokenRules(() =>
      deps.unitOfWork.run(context.market, async () => {
        const current = await deps.agents.findById(context.market, agent.id);
        if (current === null) return err(NOT_JOINED);
        const next: Agent = { ...current, payoutReady: true, version: current.version + 1 };
        await deps.agents.save(context.market, next, current.version);
        return ok({ status: payoutAccountStatus(next) });
      }),
    );
  }
}

/**
 * Opens the agent's Stripe Connect Express account when it has none (the idempotency key is the
 * agent id, so a retry opens no second one) and answers a one-time onboarding link; Stripe
 * collects identity and bank details on its own pages. Rule `permissions [agents.me.view]`.
 */
export class MyPayoutOnboardingLink extends UseCase<
  Record<string, never>,
  OnboardingLink,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-payout-onboarding-link',
    rule: { kind: 'permissions', allOf: [ME_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OnboardingLink, AgentsFailure>> {
    const deps = this.deps;
    if (!deps.gateway.enabled) return err(PAYOUTS_DISABLED);
    const found = await ownAgent(deps, context);
    if (!found.ok) return found;
    const { market } = context;
    const settings = deps.settings.get(market.marketId);
    let accountId = found.value.payoutAccountId;
    if (accountId === null) {
      const opened = await deps.gateway.createAccount({
        country: settings.payoutAccountCountry,
        idempotencyKey: `agents-account-${found.value.id}`,
        metadata: { agentId: found.value.id, marketId: market.marketId },
      });
      if (!opened.ok) return err({ code: 'agents.payout-provider', provider: opened.error.code });
      accountId = opened.value.accountId;
      const saved = await refusingBrokenRules(() =>
        deps.unitOfWork.run<null, AgentsFailure>(market, async () => {
          const current = await deps.agents.findById(market, found.value.id);
          if (current === null) return err(NOT_JOINED);
          if (current.payoutAccountId !== null) return ok(null);
          await deps.agents.save(
            market,
            { ...current, payoutAccountId: accountId, version: current.version + 1 },
            current.version,
          );
          return ok(null);
        }),
      );
      if (!saved.ok) return saved;
    }
    const link = await deps.gateway.createOnboardingLink({
      accountId: accountId,
      returnUrl: settings.payoutReturnUrl,
      refreshUrl: settings.payoutRefreshUrl,
    });
    if (!link.ok) return err({ code: 'agents.payout-provider', provider: link.error.code });
    return ok(link.value);
  }
}

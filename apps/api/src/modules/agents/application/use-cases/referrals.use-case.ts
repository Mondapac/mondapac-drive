import {
  err,
  ok,
  Temporal,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENT_VIEW, REFERRAL_MANAGE } from '../../contracts/permissions';
import type { Agent } from '../../domain/agent';
import { referralEndedAudit, referralStartedAudit } from '../../domain/audit-actions';
import { AgentsDomainError } from '../../domain/errors';
import { referralEnded, referralStarted } from '../../domain/events';
import { parseDayOrInstant } from '../../domain/periods';
import { endReferral, parseShopId, type Referral } from '../../domain/referral';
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

/** The one active referral of a shop exists already: reassign it instead. */
const SHOP_TAKEN: AgentsFailure = Object.freeze({
  code: 'agents.shop-already-referred',
  message: 'Another agent holds this shop: reassign the referral instead',
});

/**
 * Starts a referral of `shopId` to `agent` at `startsAt`, in the caller's open unit: the agent
 * active, no active referral of the shop, and no earlier referral of the shop ending after
 * `startsAt` (referrals of a shop never overlap, so every sale has at most one agent).
 */
async function startReferral(
  deps: AgentsDependencies,
  context: CallContext,
  agent: Agent,
  shopId: string,
  startsAt: Temporal.Instant,
  admin: string,
  id: Id<'Referral'> = deps.ids.next<'Referral'>(),
): Promise<Result<Referral, AgentsFailure>> {
  const { market } = context;
  if (agent.status !== 'active') {
    return err({ code: 'agents.agent-state', message: 'The agent is suspended' });
  }
  const earlier = await deps.referrals.ofShop(market, shopId);
  if (earlier.some((referral) => referral.endedAt === null)) return err(SHOP_TAKEN);
  if (
    earlier.some(
      (referral) =>
        referral.endedAt !== null && Temporal.Instant.compare(referral.endedAt, startsAt) > 0,
    )
  ) {
    throw new AgentsDomainError(
      'validation.failed',
      "startsAt must not be before the shop's previous referral ended",
    );
  }
  const now = deps.clock.now();
  const referral: Referral = {
    id,
    agentId: agent.id,
    shopId,
    startsAt,
    createdByAccountId: admin,
    createdAt: now,
    endedAt: null,
    endReason: null,
    endedByAccountId: null,
    version: 1,
  };
  await deps.referrals.add(market, referral);
  await deps.outbox.append(context, [
    referralStarted.record({
      aggregateId: referral.id,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { referralId: referral.id, agentId: agent.id },
    }),
  ]);
  await deps.audit.record(
    context,
    referralStartedAudit.entry(referral.id, { after: { agentId: agent.id, startsAt } }),
  );
  return ok(referral);
}

/** Ends `referral` now, in the caller's open unit, with the event and the audit row. */
async function finishReferral(
  deps: AgentsDependencies,
  context: CallContext,
  referral: Referral,
  reason: 'ended' | 'reassigned',
  admin: string,
  toReferralId: string | null,
): Promise<Referral> {
  const { market } = context;
  const now = deps.clock.now();
  const ended = endReferral(referral, reason, admin, now);
  await deps.referrals.save(market, ended, referral.version);
  await deps.outbox.append(context, [
    referralEnded.record({
      aggregateId: referral.id,
      aggregateVersion: ended.version,
      occurredAt: now,
      payload: { referralId: referral.id, agentId: referral.agentId, reason },
    }),
  ]);
  await deps.audit.record(
    context,
    referralEndedAudit.entry(referral.id, {
      before: { agentId: referral.agentId },
      after: {
        reason,
        endedAt: ended.endedAt!,
        toReferralId: toReferralId as Id | null,
      },
    }),
  );
  return ended;
}

export interface CreateReferralInput {
  readonly agentId: string;
  readonly shopId: unknown;
  readonly startsAt?: unknown;
}

/**
 * An admin attributes a shop to an agent from `startsAt` (absent: now; a day: its start in the
 * Market's zone; at most Market `agents.referralBackdateDays` back, so recent sales can count).
 * One active referral per shop (`agents.shop-already-referred`, and a unique index behind it).
 * Rule `permissions [agents.referral.manage]` (protected). Audited.
 */
export class CreateReferral extends UseCase<CreateReferralInput, Referral, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.create-referral',
    rule: { kind: 'permissions', allOf: [REFERRAL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreateReferralInput,
  ): Promise<Result<Referral, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    return refusingBrokenRules(() => {
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      const shopId = parseShopId(input.shopId);
      const now = deps.clock.now();
      const startsAt =
        input.startsAt === undefined || input.startsAt === null
          ? now
          : parseDayOrInstant(input.startsAt, settings.timeZone, 'startsAt');
      const earliest = now
        .toZonedDateTimeISO(settings.timeZone)
        .startOfDay()
        .subtract({ days: settings.referralBackdateDays })
        .toInstant();
      if (Temporal.Instant.compare(startsAt, earliest) < 0) {
        throw new AgentsDomainError(
          'validation.failed',
          `startsAt must be at most ${settings.referralBackdateDays} days ago`,
        );
      }
      if (Temporal.Instant.compare(startsAt, now.add({ hours: 24 * 366 })) > 0) {
        throw new AgentsDomainError('validation.failed', 'startsAt is too far ahead');
      }
      return deps.unitOfWork.run<Referral, AgentsFailure>(
        market,
        async () => {
          const agent = await deps.agents.findById(market, agentId);
          if (agent === null) return err(notFound('agent'));
          return startReferral(deps, context, agent, shopId, startsAt, admin);
        },
        { isolation: 'serializable' },
      );
    });
  }
}

export interface ReassignReferralInput {
  readonly referralId: string;
  readonly agentId: unknown;
}

/**
 * An admin moves a shop to another agent: the active referral ends now and a new one starts
 * now for `agentId`, in one unit. Sales that occurred before stay with the first agent.
 * Rule `permissions [agents.referral.manage]` (protected). Audited.
 */
export class ReassignReferral extends UseCase<ReassignReferralInput, Referral, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.reassign-referral',
    rule: { kind: 'permissions', allOf: [REFERRAL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReassignReferralInput,
  ): Promise<Result<Referral, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const referralId = idOf<'Referral'>(input.referralId, 'referralId');
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      return deps.unitOfWork.run<Referral, AgentsFailure>(
        market,
        async () => {
          const referral = await deps.referrals.findById(market, referralId);
          if (referral === null) return err(notFound('referral'));
          if (referral.endedAt !== null) {
            return err({ code: 'agents.referral-ended', message: 'The referral has ended' });
          }
          if (referral.agentId === agentId) {
            throw new AgentsDomainError('validation.failed', 'The shop is already this agent’s');
          }
          const agent = await deps.agents.findById(market, agentId);
          if (agent === null) return err(notFound('agent'));
          const nextId = deps.ids.next<'Referral'>();
          const ended = await finishReferral(deps, context, referral, 'reassigned', admin, nextId);
          const started = await startReferral(
            deps,
            context,
            agent,
            referral.shopId,
            ended.endedAt!,
            admin,
            nextId,
          );
          if (!started.ok) {
            throw new AgentsDomainError(started.error.code, started.error.message ?? 'Refused');
          }
          return ok(started.value);
        },
        { isolation: 'serializable' },
      );
    });
  }
}

/** An admin ends a referral now. Rule `permissions [agents.referral.manage]`. Audited. */
export class EndReferral extends UseCase<{ readonly referralId: string }, Referral, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.end-referral',
    rule: { kind: 'permissions', allOf: [REFERRAL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly referralId: string },
  ): Promise<Result<Referral, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const referralId = idOf<'Referral'>(input.referralId, 'referralId');
      return deps.unitOfWork.run<Referral, AgentsFailure>(market, async () => {
        const referral = await deps.referrals.findById(market, referralId);
        if (referral === null) return err(notFound('referral'));
        return ok(await finishReferral(deps, context, referral, 'ended', admin, null));
      });
    });
  }
}

export interface ListReferralsInput {
  readonly agentId?: unknown;
  readonly shopId?: unknown;
  readonly active?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/** Referrals, newest first, by agent, shop or state. Rule `permissions [agents.agent.view]`. */
export class ListReferrals extends UseCase<ListReferralsInput, Page<Referral>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.list-referrals',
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
    input: ListReferralsInput,
  ): Promise<Result<Page<Referral>, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return refusingBrokenRules(() => {
      const page = pageOf(input);
      const agentId =
        input.agentId === undefined ? undefined : idOf<'Agent'>(input.agentId, 'agentId');
      const shopId = input.shopId === undefined ? undefined : parseShopId(input.shopId);
      if (input.active !== undefined && typeof input.active !== 'boolean') {
        throw new AgentsDomainError('validation.failed', 'active must be true or false');
      }
      return this.deps.unitOfWork.run(
        market,
        async () => {
          const rows = await this.deps.referrals.list(market, {
            ...(agentId === undefined ? {} : { agentId }),
            ...(shopId === undefined ? {} : { shopId }),
            ...(input.active === undefined ? {} : { active: input.active as boolean }),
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

import type { Temporal } from '@mondapac-drive/shared-kernel';
import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AGENT_VIEW, COURIER_REFER, REFERRAL_MANAGE } from '../../contracts/permissions';
import { canonicalReferralCode, type Agent } from '../../domain/agent';
import { referralEndedAudit, referralStartedAudit } from '../../domain/audit-actions';
import { AgentsDomainError } from '../../domain/errors';
import { referralEnded, referralStarted } from '../../domain/events';
import {
  endReferral,
  parseCourierId,
  viewOf,
  type Referral,
  type ReferralSource,
  type ReferralView,
} from '../../domain/referral';
import { adminOf, courierAccountOf } from '../callers';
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

/** The driver has, or had, a referral: an admin reassigns it instead. */
const COURIER_TAKEN: AgentsFailure = Object.freeze({
  code: 'agents.courier-already-referred',
  message: 'This driver is already linked to an agent',
});

/** Carried over by a reassignment: the count, the qualification and the window. */
interface Progress {
  readonly deliveries: number;
  readonly qualifyingDeliveries: number;
  readonly qualifiedAt: Temporal.Instant | null;
  readonly commissionEndsAt: Temporal.Instant | null;
}

/** A new driver's progress: nothing counted, the Market's goal of now. */
const fresh = (deps: AgentsDependencies, context: CallContext): Progress => ({
  deliveries: 0,
  qualifyingDeliveries: deps.settings.get(context.market.marketId).qualifyingDeliveries,
  qualifiedAt: null,
  commissionEndsAt: null,
});

/**
 * Starts a referral of `courierId` to `agent` now, in the caller's open unit: the agent active,
 * and the driver never referred before unless `progress` carries a reassigned referral over.
 */
async function startReferral(
  deps: AgentsDependencies,
  context: CallContext,
  input: {
    readonly agent: Agent;
    readonly courierId: string;
    readonly source: ReferralSource;
    readonly startsAt: Temporal.Instant;
    readonly byAccountId: string;
    readonly progress: Progress;
    readonly reassigned: boolean;
    readonly id?: Id<'Referral'>;
  },
): Promise<Result<Referral, AgentsFailure>> {
  const { market } = context;
  const { agent } = input;
  if (agent.status !== 'active') {
    return err({ code: 'agents.agent-state', message: 'The agent is suspended' });
  }
  const earlier = await deps.referrals.ofCourier(market, input.courierId);
  if (earlier.some((referral) => referral.endedAt === null)) return err(COURIER_TAKEN);
  if (!input.reassigned && earlier.length > 0) return err(COURIER_TAKEN);
  const now = deps.clock.now();
  const referral: Referral = {
    id: input.id ?? deps.ids.next<'Referral'>(),
    agentId: agent.id,
    courierId: input.courierId,
    source: input.source,
    startsAt: input.startsAt,
    deliveries: input.progress.deliveries,
    qualifyingDeliveries: input.progress.qualifyingDeliveries,
    qualifiedAt: input.progress.qualifiedAt,
    commissionEndsAt: input.progress.commissionEndsAt,
    createdByAccountId: input.byAccountId,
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
    referralStartedAudit.entry(referral.id, {
      after: { agentId: agent.id, startsAt: referral.startsAt, source: referral.source },
    }),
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
  readonly courierId: unknown;
}

/** A driver who made a paid delivery already: no agent recruited them. */
const HAS_DELIVERIES: AgentsFailure = Object.freeze({
  code: 'agents.courier-has-deliveries',
  message: 'A driver links to an agent before the first delivery',
});

/**
 * An admin links a driver to an agent from now (a driver who forgot the code), on the same
 * terms as the code: only before the driver's first paid delivery
 * (`agents.courier-has-deliveries`), and at most once (`agents.courier-already-referred`;
 * reassign instead). Deliveries count from now. Rule `permissions [agents.referral.manage]` (protected). Audited.
 */
export class CreateReferral extends UseCase<CreateReferralInput, ReferralView, AgentsFailure> {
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
  ): Promise<Result<ReferralView, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      const courierId = parseCourierId(input.courierId);
      return deps.unitOfWork.run<ReferralView, AgentsFailure>(
        market,
        async () => {
          const agent = await deps.agents.findById(market, agentId);
          if (agent === null) return err(notFound('agent'));
          if (await deps.referrals.hasDelivered(market, courierId)) return err(HAS_DELIVERIES);
          const started = await startReferral(deps, context, {
            agent,
            courierId,
            source: 'admin',
            startsAt: deps.clock.now(),
            byAccountId: admin,
            progress: fresh(deps, context),
            reassigned: false,
          });
          return started.ok ? ok(viewOf(started.value, deps.clock.now())) : started;
        },
        { isolation: 'serializable' },
      );
    });
  }
}

/** A refused referral code: unknown, or its agent suspended. One answer for all. */
const CODE_REJECTED: AgentsFailure = Object.freeze({
  code: 'agents.referral-code-rejected',
  message: 'This referral code is not valid',
});

/** Whether the signed-in courier is linked to an agent. Rule `permissions [agents.courier.refer]`. */
export class GetCourierReferral extends UseCase<
  Record<string, never>,
  { readonly linked: boolean },
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.get-courier-referral',
    rule: { kind: 'permissions', allOf: [COURIER_REFER.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly linked: boolean }, AgentsFailure>> {
    const courier = courierAccountOf(context);
    if (courier === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => ok({ linked: (await this.deps.referrals.ofCourier(market, courier)).length > 0 }),
      { readOnly: true },
    );
  }
}

/**
 * The signed-in courier links itself to the agent whose referral code it typed while signing
 * up in the courier app. Only a driver payouts has paid for no delivery yet may link
 * (`agents.courier-has-deliveries`), and only once (`agents.courier-already-referred`). Codes
 * are counted per courier (Market `agents.referralAttemptsPerHour`, then 429). Rule
 * `permissions [agents.courier.refer]`. Audited, the courier as actor.
 */
export class LinkCourierReferral extends UseCase<
  { readonly code: unknown },
  { readonly linked: boolean },
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.link-courier-referral',
    rule: { kind: 'permissions', allOf: [COURIER_REFER.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly code: unknown },
  ): Promise<Result<{ readonly linked: boolean }, AgentsFailure>> {
    const courier = courierAccountOf(context);
    if (courier === null) return err(ACCESS_DENIED);
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    const counted = await deps.limiter.count('referral-link', `${market.marketId}:${courier}`);
    if (counted.count > settings.referralAttemptsPerHour) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
    const code = canonicalReferralCode(input.code);
    if (code === null) return err(CODE_REJECTED);
    return refusingBrokenRules(() =>
      deps.unitOfWork.run<{ readonly linked: boolean }, AgentsFailure>(
        market,
        async () => {
          const agent = await deps.agents.findByReferralCode(market, code);
          if (agent === null || agent.status !== 'active') return err(CODE_REJECTED);
          if (await deps.referrals.hasDelivered(market, courier)) return err(HAS_DELIVERIES);
          const started = await startReferral(deps, context, {
            agent,
            courierId: courier,
            source: 'code',
            startsAt: deps.clock.now(),
            byAccountId: courier,
            progress: fresh(deps, context),
            reassigned: false,
          });
          return started.ok ? ok({ linked: true }) : started;
        },
        { isolation: 'serializable' },
      ),
    );
  }
}

export interface ReassignReferralInput {
  readonly referralId: string;
  readonly agentId: unknown;
}

/**
 * An admin moves a driver to another agent: the active referral ends now and a new one starts
 * now for `agentId`, in one unit, keeping the count, the qualification and the window.
 * Deliveries made before stay with the first agent.
 * Rule `permissions [agents.referral.manage]` (protected). Audited.
 */
export class ReassignReferral extends UseCase<ReassignReferralInput, ReferralView, AgentsFailure> {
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
  ): Promise<Result<ReferralView, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const referralId = idOf<'Referral'>(input.referralId, 'referralId');
      const agentId = idOf<'Agent'>(input.agentId, 'agentId');
      return deps.unitOfWork.run<ReferralView, AgentsFailure>(
        market,
        async () => {
          const referral = await deps.referrals.findById(market, referralId);
          if (referral === null) return err(notFound('referral'));
          if (referral.endedAt !== null) {
            return err({ code: 'agents.referral-ended', message: 'The referral has ended' });
          }
          if (referral.agentId === agentId) {
            throw new AgentsDomainError('validation.failed', 'The driver is already this agent’s');
          }
          const agent = await deps.agents.findById(market, agentId);
          if (agent === null) return err(notFound('agent'));
          const nextId = deps.ids.next<'Referral'>();
          const ended = await finishReferral(deps, context, referral, 'reassigned', admin, nextId);
          const started = await startReferral(deps, context, {
            agent,
            courierId: referral.courierId,
            source: 'admin',
            startsAt: ended.endedAt!,
            byAccountId: admin,
            progress: {
              deliveries: referral.deliveries,
              qualifyingDeliveries: referral.qualifyingDeliveries,
              qualifiedAt: referral.qualifiedAt,
              commissionEndsAt: referral.commissionEndsAt,
            },
            reassigned: true,
            id: nextId,
          });
          if (!started.ok) {
            throw new AgentsDomainError(started.error.code, started.error.message ?? 'Refused');
          }
          return ok(viewOf(started.value, deps.clock.now()));
        },
        { isolation: 'serializable' },
      );
    });
  }
}

/** An admin ends a referral now. Rule `permissions [agents.referral.manage]`. Audited. */
export class EndReferral extends UseCase<
  { readonly referralId: string },
  ReferralView,
  AgentsFailure
> {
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
  ): Promise<Result<ReferralView, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const deps = this.deps;
    return refusingBrokenRules(() => {
      const referralId = idOf<'Referral'>(input.referralId, 'referralId');
      return deps.unitOfWork.run<ReferralView, AgentsFailure>(market, async () => {
        const referral = await deps.referrals.findById(market, referralId);
        if (referral === null) return err(notFound('referral'));
        const ended = await finishReferral(deps, context, referral, 'ended', admin, null);
        return ok(viewOf(ended, deps.clock.now()));
      });
    });
  }
}

export interface ListReferralsInput {
  readonly agentId?: unknown;
  readonly courierId?: unknown;
  readonly active?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/** Referrals, newest first, by agent, driver or state. Rule `permissions [agents.agent.view]`. */
export class ListReferrals extends UseCase<ListReferralsInput, Page<ReferralView>, AgentsFailure> {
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
  ): Promise<Result<Page<ReferralView>, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return refusingBrokenRules(() => {
      const page = pageOf(input);
      const agentId =
        input.agentId === undefined ? undefined : idOf<'Agent'>(input.agentId, 'agentId');
      const courierId = input.courierId === undefined ? undefined : parseCourierId(input.courierId);
      if (input.active !== undefined && typeof input.active !== 'boolean') {
        throw new AgentsDomainError('validation.failed', 'active must be true or false');
      }
      return this.deps.unitOfWork.run(
        market,
        async () => {
          const rows = await this.deps.referrals.list(market, {
            ...(agentId === undefined ? {} : { agentId }),
            ...(courierId === undefined ? {} : { courierId }),
            ...(input.active === undefined ? {} : { active: input.active as boolean }),
            ...(page.after === undefined ? {} : { after: page.after }),
            limit: page.limit + 1,
          });
          const now = this.deps.clock.now();
          return ok(pageFrom(rows, page.limit, (row) => viewOf(row, now)));
        },
        { readOnly: true },
      );
    });
  }
}

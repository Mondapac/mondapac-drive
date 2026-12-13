import { timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ME_VIEW } from '../../contracts/permissions';
import type { Agent } from '../../domain/agent';
import { agentJoinedAudit } from '../../domain/audit-actions';
import {
  canonicalCode,
  canonicalContact,
  redeem,
  release,
  reserve,
  usableAt,
  type VerificationCode,
} from '../../domain/codes';
import { AgentsDomainError } from '../../domain/errors';
import { agentJoined } from '../../domain/events';
import type { RateChange } from '../../domain/rates';
import { agentAccountOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type AgentsFailure } from '../failure';

/** One answer for every refusal of a code: unknown, used, revoked, expired, held, or for another person. */
export const CODE_REJECTED: AgentsFailure = Object.freeze({ code: 'agents.code-rejected' });

export interface JoinInput {
  readonly code: unknown;
  readonly email: unknown;
  readonly phone?: unknown;
  readonly displayName: unknown;
  readonly password: unknown;
}

export interface Joined {
  readonly agent: Agent;
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

/** Whether the person presenting the code is the one it was issued to. */
function bindsTo(
  deps: AgentsDependencies,
  context: CallContext,
  code: VerificationCode,
  email: string | null,
  phone: unknown,
): boolean {
  const { marketId } = context.market;
  try {
    if (code.contactKind === 'email') {
      return (
        email !== null && same(code.contactHash, deps.secrets.contactHash(marketId, 'email', email))
      );
    }
    const canonical = canonicalContact('phone', phone, 'phone');
    return same(code.contactHash, deps.secrets.contactHash(marketId, 'phone', canonical));
  } catch (error) {
    if (error instanceof AgentsDomainError) return false;
    throw error;
  }
}

/**
 * The last step of a join or a redemption, in one unit: the code used (by the holder of
 * `reservationId`, or by nobody else meanwhile), the agent created active with the code's rate
 * (or the Market's default) from now, the event and the audit row bound to the code.
 */
async function becomeAgent(
  deps: AgentsDependencies,
  context: CallContext,
  codeId: Id<'VerificationCode'>,
  accountId: string,
  reservationId: string | null,
): Promise<Result<Joined, AgentsFailure>> {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  return deps.unitOfWork.run<Joined, AgentsFailure>(market, async () => {
    const now = deps.clock.now();
    const code = await deps.codes.findById(market, codeId);
    if (code === null || !usableAt(code, now, reservationId)) return err(CODE_REJECTED);
    if ((await deps.agents.findByAccount(market, accountId)) !== null) {
      return err({ code: 'agents.already-joined' });
    }
    // A fresh referral code; a clash (about 1 in 10^11 per pair) draws again.
    let referralCode = deps.secrets.newReferralCode();
    for (let tries = 0; (await deps.agents.findByReferralCode(market, referralCode)) !== null;) {
      tries += 1;
      if (tries >= 5) throw new Error('join: no free referral code after 5 draws');
      referralCode = deps.secrets.newReferralCode();
    }
    const agent: Agent = {
      id: deps.ids.next<'Agent'>(),
      accountId,
      status: 'active',
      codeId: code.id,
      referralCode,
      payoutAccountId: null,
      payoutReady: false,
      joinedAt: now,
      statusChangedAt: now,
      version: 1,
    };
    const rateBps = code.rateBps ?? settings.defaultRateBps;
    const rate: RateChange = {
      id: deps.ids.next<'AgentRate'>(),
      agentId: agent.id,
      rateBps,
      effectiveFrom: now,
      setAt: now,
      setByAccountId: null,
    };
    await deps.codes.save(market, redeem(code, agent.id, reservationId, now), code.version);
    await deps.agents.add(market, agent);
    await deps.agents.addRate(market, rate);
    await deps.outbox.append(context, [
      agentJoined.record({
        aggregateId: agent.id,
        aggregateVersion: 1,
        occurredAt: now,
        payload: { agentId: agent.id, accountId: accountId as Id, codeId: code.id },
      }),
    ]);
    await deps.audit.record(
      context,
      agentJoinedAudit.entry(agent.id, {
        after: { accountId: accountId as Id, boundSubjectId: code.id, rateBps },
      }),
    );
    return ok({ agent });
  });
}

/**
 * A person joins as an agent with a verification code (handoff 56). Rule `anonymous`, behind
 * the identity rate limit: the code is the credential.
 *
 * 1. One unit: the code (by its keyed hash) is usable and was issued to this email or phone;
 *    it is reserved for this join for ten minutes, so two joins cannot both use it. Every
 *    refusal is the same `agents.code-rejected`.
 * 2. identity opens the account (its own rules for the name and the password; an address an
 *    agent account already has is `agents.join-email-taken`). A refusal gives the reservation
 *    back, so the person can correct and retry at once.
 * 3. One unit: the code redeemed, the agent created with its starting rate; event and audit.
 *
 * If step 3 never runs (a crash), the account exists without an agent: the person signs in and
 * redeems the code ({@link RedeemCode}) once the reservation has run out. No session is opened.
 */
export class JoinAsAgent extends UseCase<JoinInput, Joined, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.join-as-agent',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('JoinAsAgent');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: JoinInput,
  ): Promise<Result<Joined, AgentsFailure>> {
    const result = await this.join(context, input);
    this.#logger.log({
      msg: 'agents.join',
      outcome: result.ok ? 'agents.joined' : result.error.code,
      ...(result.ok ? { agentId: result.value.agent.id } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async join(
    context: CallContext,
    input: JoinInput,
  ): Promise<Result<Joined, AgentsFailure>> {
    const { market } = context;
    const deps = this.deps;
    const canonical = canonicalCode(input.code);
    if (canonical === null) return err(CODE_REJECTED);
    let email: string;
    try {
      email = canonicalContact('email', input.email, 'email');
    } catch {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    const codeHash = deps.secrets.codeHash(market.marketId, canonical);
    const reservationId = deps.ids.next<'Reservation'>() as string;

    // 1. Find, check and reserve the code.
    const reserved = await refusingBrokenRules(() =>
      deps.unitOfWork.run<VerificationCode, AgentsFailure>(market, async () => {
        const now = deps.clock.now();
        const code = await deps.codes.findByHash(market, codeHash);
        if (
          code === null ||
          !usableAt(code, now) ||
          !bindsTo(deps, context, code, email, input.phone)
        ) {
          return err(CODE_REJECTED);
        }
        const held = reserve(code, reservationId, now);
        await deps.codes.save(market, held, code.version);
        return ok(held);
      }),
    );
    if (!reserved.ok) {
      return reserved.error.code === 'agents.conflict' ? err(CODE_REJECTED) : reserved;
    }
    const codeId = reserved.value.id;

    // 2. identity opens the account, outside any unit of ours.
    const account = await deps.accounts.register(context, {
      codeId,
      email,
      displayName: typeof input.displayName === 'string' ? input.displayName : '',
      password: typeof input.password === 'string' ? input.password : '',
    });
    if (!account.ok) {
      await this.giveBack(context, codeId, reservationId);
      const { code } = account.error;
      if (code === 'identity.email-taken') return err({ code: 'agents.join-email-taken' });
      return err(account.error as AgentsFailure);
    }

    // 3. Redeem and create the agent.
    return refusingBrokenRules(() =>
      becomeAgent(deps, context, codeId, account.value.accountId, reservationId),
    );
  }

  private async giveBack(
    context: CallContext,
    codeId: Id<'VerificationCode'>,
    reservationId: string,
  ): Promise<void> {
    const { market } = context;
    try {
      await this.deps.unitOfWork.run(market, async () => {
        const code = await this.deps.codes.findById(market, codeId);
        if (code !== null && code.reservationId === reservationId) {
          await this.deps.codes.save(market, release(code, reservationId), code.version);
        }
        return ok(undefined);
      });
    } catch {
      // The reservation then simply runs out.
      this.#logger.warn({
        msg: 'agents.join.reservation-not-released',
        codeId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
  }
}

export interface RedeemInput {
  readonly code: unknown;
  readonly phone?: unknown;
}

/**
 * A signed-in agent account that is not an agent yet redeems a code (a join that stopped after
 * identity opened the account). Rule `permissions [agents.me.view]`, agents only. The code must
 * have been issued to the account's own sign-in address, or to the phone given.
 */
export class RedeemCode extends UseCase<RedeemInput, Joined, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.redeem-code',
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
    input: RedeemInput,
  ): Promise<Result<Joined, AgentsFailure>> {
    const accountId = agentAccountOf(context);
    if (accountId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const deps = this.deps;
    const canonical = canonicalCode(input.code);
    if (canonical === null) return err(CODE_REJECTED);
    const email = await deps.accounts.ownEmail(context);
    const found = await deps.unitOfWork.run(
      market,
      async () => {
        const existing = await deps.agents.findByAccount(market, accountId);
        const code = await deps.codes.findByHash(
          market,
          deps.secrets.codeHash(market.marketId, canonical),
        );
        return ok({ existing, code });
      },
      { readOnly: true },
    );
    if (!found.ok) return found;
    if (found.value.existing !== null) return err({ code: 'agents.already-joined' });
    const code = found.value.code;
    const canonicalEmail =
      email === null
        ? null
        : (() => {
            try {
              return canonicalContact('email', email, 'email');
            } catch {
              return null;
            }
          })();
    if (
      code === null ||
      !usableAt(code, deps.clock.now()) ||
      !bindsTo(deps, context, code, canonicalEmail, input.phone)
    ) {
      return err(CODE_REJECTED);
    }
    return refusingBrokenRules(() => becomeAgent(deps, context, code.id, accountId, null));
  }
}

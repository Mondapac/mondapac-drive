import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PortalSecondFactorAudit } from '../../domain/audit';
import { encodeBase32, otpauthUri } from '../../domain/otpauth';
import { displayRecoveryCode } from '../../domain/recovery-code';
import { SecondFactor } from '../../domain/second-factor';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import {
  checkPresentedCode,
  newRecoveryCodes,
  recordCodeFailure,
  reserveSecondFactor,
  secondFactorCounter,
  spendCode,
} from '../second-factor/code-check';
import { codeField, type FactorStepFailure } from '../second-factor/factor-device';
import {
  SignedInFactorStep,
  type SignedInFactorDependencies,
} from '../second-factor/signed-in-factor-step';

export interface StartPortalSecondFactorOutput {
  readonly code: 'second-factor-enrolment-started';
  /** Shown once; never logged or stored in clear. */
  readonly secret: string;
  readonly otpauthUri: string;
}

export type StartPortalSecondFactorFailure =
  | { readonly code: 'second-factor.unavailable' }
  | { readonly code: 'second-factor.already-active' }
  | { readonly code: 'access.denied' };

export interface StartPortalSecondFactorDependencies extends SignedInFactorDependencies {
  readonly policy: IdentityMarketPolicy;
  readonly ids: IdGenerator;
}

/**
 * A signed-in portal person starts enrolling an authenticator app (package 106). Rule
 * `own-resources`: their own account only. Refused while the Market's setting is `off`, and over
 * an active factor (remove it first). A stale pending factor gives way to the new one.
 */
export class StartPortalSecondFactor extends UseCase<
  Record<string, never>,
  StartPortalSecondFactorOutput,
  StartPortalSecondFactorFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-portal-second-factor',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartPortalSecondFactorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<StartPortalSecondFactorOutput, StartPortalSecondFactorFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'merchant-user') {
      return err({ code: 'access.denied' });
    }
    if (this.deps.policy.merchantPortal(market).secondFactor === 'off') {
      return err({ code: 'second-factor.unavailable' });
    }
    const accountId = actor.accountId;
    const account = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.accounts.findById(market, accountId)),
      { readOnly: true },
    );
    if (!account.ok || account.value === null) return err({ code: 'access.denied' });
    const email = account.value.state.email.typed;
    const secret = this.deps.secrets.newSecret();
    let sealed: string;
    let shown: { readonly secret: string; readonly otpauthUri: string };
    try {
      sealed = await this.deps.secrets.seal(market, accountId, secret);
      shown = {
        secret: encodeBase32(secret),
        otpauthUri: otpauthUri({
          issuer: this.deps.policy.mailSender(market).name,
          accountName: email,
          secret,
        }),
      };
    } finally {
      secret.fill(0);
    }
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<StartPortalSecondFactorOutput, StartPortalSecondFactorFailure>> => {
        if (!(await this.deps.accounts.lockCredential(market, accountId))) {
          return err({ code: 'access.denied' });
        }
        const existing = await this.deps.factors.findByAccount(market, accountId);
        if (existing !== null && existing.isActive) {
          return err({ code: 'second-factor.already-active' });
        }
        if (existing !== null) await this.deps.factors.removeOf(market, accountId);
        await this.deps.factors.add(
          market,
          SecondFactor.startEnrolment({
            id: this.deps.ids.next<'SecondFactor'>(),
            marketId: market.marketId,
            accountId,
            secretCiphertext: sealed,
            now: this.deps.clock.now(),
          }),
        );
        return ok({ code: 'second-factor-enrolment-started', ...shown });
      },
    );
  }
}

export interface PortalSecondFactorCodeInput {
  readonly code: string;
}

export interface ConfirmPortalSecondFactorOutput {
  readonly code: 'second-factor-activated';
  readonly recoveryCodes: readonly string[];
}

export interface PortalSecondFactorDependencies extends SignedInFactorDependencies {
  readonly sessions: SessionRepository;
  readonly challenges: SignInChallengeRepository;
  readonly factors: SecondFactorRepository;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
}

/**
 * The first valid code of the new app activates the factor (package 106). Rule `own-resources`.
 * Wrong codes count on `second-factor.account` like every other code step; on success every
 * other session of the account ends and the recovery codes are shown once.
 */
export class ConfirmPortalSecondFactor extends UseCase<
  PortalSecondFactorCodeInput,
  ConfirmPortalSecondFactorOutput,
  FactorStepFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.confirm-portal-second-factor',
    rule: { kind: 'own-resources' },
  };

  readonly #logger = new Logger('ConfirmPortalSecondFactor');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalSecondFactorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PortalSecondFactorCodeInput,
  ): Promise<Result<ConfirmPortalSecondFactorOutput, FactorStepFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'merchant-user') {
      return err({ code: 'access.denied' });
    }
    const presented = codeField(input.code, false);
    if (!presented.ok) return err(presented.error);
    const throttle = this.deps.policy.secondFactorThrottle(market);
    if (throttle === null || this.deps.policy.merchantPortal(market).secondFactor === 'off') {
      return err({ code: 'second-factor.unavailable' });
    }
    const accountId = actor.accountId;

    const reserved = await this.deps.unitOfWork.run(market, async () => {
      const account = await this.deps.accounts.findById(market, accountId);
      const factor = await this.deps.factors.findByAccount(market, accountId);
      if (account === null || factor === null || factor.isActive) return ok(null);
      const counter = secondFactorCounter(
        this.deps.keys,
        market,
        'merchant-user',
        account.state.email.normalized,
        throttle,
      );
      const attempt = await reserveSecondFactor(
        this.deps.throttles,
        market,
        counter,
        this.deps.clock.now(),
      );
      return ok({ factor, attempt });
    });
    if (!reserved.ok) return err({ code: 'access.unavailable' });
    if (reserved.value === null) return err({ code: 'second-factor.unavailable' });
    const { factor, attempt } = reserved.value;
    if (attempt.kind === 'locked') {
      return err({ code: 'second-factor.locked', retryAfterSeconds: attempt.retryAfterSeconds });
    }
    const check = await checkPresentedCode(
      { secrets: this.deps.secrets, clock: this.deps.clock },
      this.#logger,
      context,
      accountId,
      factor.state.secretCiphertext,
      presented.value,
    );
    const fresh = await newRecoveryCodes(this.deps.secrets, market, accountId);

    type Closed = { readonly kind: 'done' } | { readonly kind: 'failed'; readonly locked: boolean };
    const closed = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<Closed, FactorStepFailure>> => {
        const now = this.deps.clock.now();
        if (!(await this.deps.accounts.lockCredential(market, accountId))) {
          return err({ code: 'session.invalid' });
        }
        const current = await this.deps.factors.findByAccount(market, accountId);
        if (current === null || current.state.id !== factor.state.id || current.isActive) {
          return err({ code: 'second-factor.unavailable' });
        }
        const activated =
          check.kind === 'totp' &&
          current.activate({
            acceptedStep: check.step,
            recoveryCodeHashes: fresh.hashes,
            now,
          }).ok;
        if (!activated) {
          const locked = await recordCodeFailure(
            this.deps,
            context,
            attempt.reserved,
            accountId,
            now,
          );
          // `ok`, so the counted failure commits.
          return ok({ kind: 'failed', locked });
        }
        await this.deps.factors.save(market, current);
        await this.deps.outbox.append(context, current.pendingEvents);
        await this.deps.throttles.release(market, [attempt.reserved.reservation]);
        await this.deps.sessions.revokeAllOf(
          market,
          accountId,
          'second-factor-activated',
          now,
          actor.sessionId,
        );
        await this.deps.challenges.voidAllOf(market, accountId);
        await this.deps.audit.record(
          context,
          PortalSecondFactorAudit.entry(accountId, { after: { active: true } }),
        );
        return ok({ kind: 'done' });
      },
    );
    if (!closed.ok) return err(closed.error);
    if (closed.value.kind === 'failed') {
      return err(
        closed.value.locked
          ? { code: 'second-factor.locked', retryAfterSeconds: throttle.blockMinutes * 60 }
          : { code: 'second-factor.invalid' },
      );
    }
    return ok({
      code: 'second-factor-activated',
      recoveryCodes: fresh.codes.map(displayRecoveryCode),
    });
  }
}

export interface RemovePortalSecondFactorOutput {
  readonly code: 'second-factor-removed';
}

/**
 * A portal person turns their own second factor off, proving it with a code or a recovery code
 * (package 106). Rule `own-resources`. Refused while the Market requires one.
 */
export class RemovePortalSecondFactor extends UseCase<
  PortalSecondFactorCodeInput,
  RemovePortalSecondFactorOutput,
  FactorStepFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.remove-portal-second-factor',
    rule: { kind: 'own-resources' },
  };

  readonly #logger = new Logger('RemovePortalSecondFactor');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalSecondFactorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PortalSecondFactorCodeInput,
  ): Promise<Result<RemovePortalSecondFactorOutput, FactorStepFailure>> {
    const { market } = context;
    const presented = codeField(input.code, true);
    if (!presented.ok) return err(presented.error);
    const throttle = this.deps.policy.secondFactorThrottle(market);
    if (throttle === null || this.deps.policy.merchantPortal(market).secondFactor === 'required') {
      return err({ code: 'second-factor.unavailable' });
    }
    const step = new SignedInFactorStep(this.deps, this.#logger, 'merchant-user');
    return step.run<RemovePortalSecondFactorOutput>(context, presented.value, throttle, {
      secretOf: (factor) => factor.state.secretCiphertext,
      spend: (factor, check, now) =>
        spendCode(this.deps.factors, market, factor.state.id, check, now),
      succeed: async ({ account, factor, now }) => {
        const accountId = account.state.id;
        factor.recordReset(now);
        await this.deps.factors.removeOf(market, accountId);
        await this.deps.outbox.append(context, factor.pendingEvents);
        await this.deps.challenges.voidAllOf(market, accountId);
        await this.deps.audit.record(
          context,
          PortalSecondFactorAudit.entry(accountId, { after: { active: false } }),
        );
        return ok({ code: 'second-factor-removed' });
      },
    });
  }
}

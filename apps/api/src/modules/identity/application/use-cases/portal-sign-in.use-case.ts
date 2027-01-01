import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseEmailAddress } from '../../domain/email-address';
import { MAX_PASSWORD_BYTES } from '../../domain/password-policy';
import { openSession } from '../../domain/session';
import type { FieldProblem } from '../field-problem';
import type { MerchantMembershipRepository } from '../ports/merchant.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { OpaqueTokens } from '../ports/second-factor-tokens';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens } from '../ports/session-secrets';
import { secondFactorStepPolicy } from '../second-factor/admin-policy';
import {
  ChallengeCodeStep,
  type ChallengeStepDependencies,
  type ChallengeStepRefusal,
} from '../second-factor/challenge-code-step';
import { parsePresentedCode, spendCode } from '../second-factor/code-check';
import { PortalSignInStep, type PortalSignInStepOutcome } from '../sign-in/portal-second-step';
import {
  SignInFlow,
  type SignInClient,
  type SignInDependencies,
  type SignInRefusal,
} from '../sign-in/sign-in-flow';

export interface SignInMerchantUserInput {
  readonly email: string;
  readonly password: string;
  readonly client: SignInClient;
}

export type SignInMerchantUserFailure =
  { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] } | SignInRefusal;

export interface SignInMerchantUserDependencies extends SignInDependencies {
  readonly memberships: MerchantMembershipRepository;
  readonly factors: ChallengeStepDependencies['factors'];
  readonly challenges: ChallengeStepDependencies['challenges'];
  readonly challengeTokens: OpaqueTokens;
}

/**
 * Sign-in to the merchant portal (package 106): the password sequence of every population
 * ({@link SignInFlow}), then {@link PortalSignInStep}. An unknown address, a wrong password, an
 * account of another population or Market and a removed member all answer `credentials.invalid`.
 */
export class SignInMerchantUser extends UseCase<
  SignInMerchantUserInput,
  PortalSignInStepOutcome,
  SignInMerchantUserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-in-merchant-user',
    rule: { kind: 'anonymous' },
  };

  readonly #flow: SignInFlow;

  constructor(gate: UseCaseGate, deps: SignInMerchantUserDependencies) {
    super(gate);
    this.#flow = new SignInFlow('merchant-user', deps, null, new PortalSignInStep(deps));
  }

  protected async handle(
    context: CallContext,
    input: SignInMerchantUserInput,
  ): Promise<Result<PortalSignInStepOutcome, SignInMerchantUserFailure>> {
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      return err({ code: 'validation.failed', fields: [{ path: 'password', code: 'length' }] });
    }
    return this.#flow.runPortal(context, email.value, input.password, input.client);
  }
}

export interface CompletePortalSignInInput {
  readonly challengeToken: string;
  /** Six digits from the app, or a recovery code. */
  readonly code: string;
  readonly client: SignInClient;
}

export interface CompletePortalSignInOutput {
  readonly code: 'signed-in';
  readonly token: string;
}

export type CompletePortalSignInFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | ChallengeStepRefusal
  | { readonly code: 'account.disabled' };

export interface CompletePortalSignInDependencies extends ChallengeStepDependencies {
  readonly sessions: SessionRepository;
  readonly tokens: SessionTokens;
  readonly memberships: MerchantMembershipRepository;
  readonly policy: IdentityMarketPolicy;
}

/** The portal's code step: the admin's ({@link ChallengeCodeStep}) for the `merchant-user`. */
export class CompletePortalSignIn extends UseCase<
  CompletePortalSignInInput,
  CompletePortalSignInOutput,
  CompletePortalSignInFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.complete-merchant-user-sign-in',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('CompletePortalSignIn');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CompletePortalSignInDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CompletePortalSignInInput,
  ): Promise<Result<CompletePortalSignInOutput, CompletePortalSignInFailure>> {
    const { market } = context;
    const presented = parsePresentedCode(input.code);
    if (presented === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
    }
    const policy = secondFactorStepPolicy(this.deps.policy, market);
    const lifetime = this.deps.policy.sessionLifetime(market, 'merchant-user');
    if (policy === null || lifetime === null) return err({ code: 'access.unavailable' });
    const issued = this.deps.tokens.issue();

    const step: ChallengeCodeStep<null> = new ChallengeCodeStep(
      this.deps,
      {
        purpose: 'second-factor',
        population: 'merchant-user',
        factorState: 'active',
        secretOf: (factor) => factor.state.secretCiphertext,
        spend: (factor, check, now) =>
          spendCode(this.deps.factors, market, factor.state.id, check, now),
        succeed: async ({ account, now }) => {
          const accountId = account.state.id;
          const membership = await this.deps.memberships.findActiveByAccount(market, accountId);
          if (account.state.status !== 'active' || membership === null) {
            return { kind: 'refused', code: 'account.disabled' };
          }
          const session = openSession({
            id: this.deps.ids.next<'Session'>(),
            marketId: market.marketId,
            accountId,
            population: 'merchant-user',
            merchantId: membership.merchantId,
            transport: 'cookie',
            device: input.client.device ?? null,
            lifetime,
            now,
          });
          await this.deps.sessions.add(market, session, issued.tokenHash);
          await step.record(context, input.client, accountId, 'signed-in', now, session.id);
          return { kind: 'done', value: null };
        },
      },
      this.#logger,
    );
    const outcome = await step.run(context, input.challengeToken, presented, input.client, policy);
    if (!outcome.ok) return err(outcome.error as CompletePortalSignInFailure);
    return ok({ code: 'signed-in', token: issued.token });
  }
}

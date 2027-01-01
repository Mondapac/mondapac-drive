import type { CallContext, Id, IdGenerator, Temporal } from '@mondapac-drive/shared-kernel';
import type { Account } from '../../domain/account';
import type { DeviceCode } from '../../domain/device';
import { openSession, type SessionLifetime } from '../../domain/session';
import { issueChallenge } from '../../domain/sign-in-challenge';
import type { IssuedLinkToken } from '../ports/link-secrets';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { MerchantMembershipRepository } from '../ports/merchant.repository';
import type { OpaqueTokens } from '../ports/second-factor-tokens';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { IssuedSessionToken } from '../ports/session-secrets';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import { lockedFor } from '../second-factor/code-check';

export interface PortalSignInStepDependencies {
  readonly memberships: Pick<MerchantMembershipRepository, 'findActiveByAccount'>;
  readonly factors: SecondFactorRepository;
  readonly challenges: SignInChallengeRepository;
  readonly sessions: SessionRepository;
  readonly challengeTokens: OpaqueTokens;
  readonly policy: IdentityMarketPolicy;
  readonly ids: IdGenerator;
}

export type PortalSignInStepOutcome =
  | {
      readonly code: 'signed-in';
      readonly token: string;
      readonly sessionId: Id<'Session'>;
      readonly absoluteLifetimeSeconds: number;
    }
  | { readonly code: 'second-factor-required'; readonly challengeToken: string }
  | { readonly code: 'second-factor.locked'; readonly retryAfterSeconds: number };

/**
 * What a correct password of a store's person leads to (package 106), inside the closing unit of
 * {@link SignInFlow}: their active membership decides the session's store; an enrolled second
 * factor is always asked for, even when the Market's setting is now `off`, so turning the setting
 * off never drops a protection a person chose; otherwise a cookie session.
 */
export class PortalSignInStep {
  constructor(private readonly deps: PortalSignInStepDependencies) {}

  issueToken(): IssuedLinkToken {
    return this.deps.challengeTokens.issue();
  }

  /** Null: this account signs in to no store (removed from its team). */
  async decide(
    context: CallContext,
    account: Account,
    tokens: { readonly session: IssuedSessionToken; readonly challenge: IssuedLinkToken },
    lifetime: SessionLifetime,
    device: DeviceCode | null,
    now: Temporal.Instant,
  ): Promise<PortalSignInStepOutcome | null> {
    const { market } = context;
    const accountId = account.state.id;
    const membership = await this.deps.memberships.findActiveByAccount(market, accountId);
    if (membership === null) return null;
    const factor = await this.deps.factors.findByAccount(market, accountId);
    if (factor !== null && factor.isActive) {
      const challengePolicy = this.deps.policy.challengePolicy(market);
      const throttle = this.deps.policy.secondFactorThrottle(market);
      if (challengePolicy === null || throttle === null) {
        throw new Error('PortalSignInStep: no second-factor policy in this Market');
      }
      const wait = lockedFor(factor.state.lockedAt, throttle, now);
      if (wait !== null) return { code: 'second-factor.locked', retryAfterSeconds: wait };
      const challenge = issueChallenge({
        id: this.deps.ids.next<'SignInChallenge'>(),
        marketId: market.marketId,
        accountId,
        purpose: 'second-factor',
        credentialChangedAt: account.state.credential.changedAt,
        policy: challengePolicy,
        now,
      });
      await this.deps.challenges.add(market, challenge, tokens.challenge.tokenHash);
      return { code: 'second-factor-required', challengeToken: tokens.challenge.token };
    }
    const session = openSession({
      id: this.deps.ids.next<'Session'>(),
      marketId: market.marketId,
      accountId,
      population: 'merchant-user',
      merchantId: membership.merchantId,
      transport: 'cookie',
      device,
      lifetime,
      now,
    });
    await this.deps.sessions.add(market, session, tokens.session.tokenHash);
    return {
      code: 'signed-in',
      token: tokens.session.token,
      sessionId: session.id,
      absoluteLifetimeSeconds: lifetime.absoluteLifetimeSeconds,
    };
  }
}

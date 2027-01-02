import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PORTAL_FACTOR_RESET_KEY, PORTAL_MERCHANT_REVIEW_KEY } from '../../contracts/portal-keys';
import { MerchantReviewedAudit, PortalSecondFactorResetAudit } from '../../domain/audit';
import { parseDisplayName } from '../../domain/display-name';
import { parseEmailAddress } from '../../domain/email-address';
import {
  hasForbiddenFormatting,
  MAX_DECLINE_REASON,
  type MerchantSignupSource,
  type MerchantStateCode,
} from '../../domain/merchant';
import { isWellFormedText } from '../../domain/well-formed-text';
import type { FieldProblem } from '../field-problem';
import {
  asActingAdmin,
  type MerchantAdminDependencies,
  type MerchantAdminRefusal,
} from '../merchants/merchant-admin';
import {
  issuePortalInvitation,
  type PortalInvitationDependencies,
  type PortalInvitationRefusal,
} from '../portal/portal-invitations';
import { activeOwners, portalMembers, recordMerchantNotice } from '../portal/portal-shared';
import type { AccountRepository } from '../ports/account.repository';
import { InvitationAlreadyPendingError } from '../ports/invitation.repository';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';

/** The admin's review of outside stores (package 106). */
export interface MerchantReviewDependencies
  extends MerchantAdminDependencies, PortalInvitationDependencies {
  readonly accounts: AccountRepository;
  readonly roles: Pick<RoleRepository, 'findById' | 'findBySeedCode'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'findByAccount'>;
  readonly outbox: OutboxWriter;
  readonly factors: SecondFactorRepository;
  readonly challenges: SignInChallengeRepository;
}

const RULE: AccessDeclaration['rule'] = {
  kind: 'permissions',
  allOf: [PORTAL_MERCHANT_REVIEW_KEY],
};
const KEYS = [PORTAL_MERCHANT_REVIEW_KEY];

export interface ReviewMerchantRow {
  readonly merchantId: Id<'Merchant'>;
  readonly name: string;
  readonly state: MerchantStateCode;
  readonly businessNumber: string | null;
  readonly contactPhone: string | null;
  readonly signupSource: MerchantSignupSource;
  readonly declineReason: string | null;
  readonly createdAt: Temporal.Instant;
  /** The first owner's address; null while there is none. */
  readonly ownerEmail: string | null;
}

export class ListMerchantsForReview extends UseCase<
  { readonly state: MerchantStateCode | null },
  { readonly items: readonly ReviewMerchantRow[] },
  MerchantAdminRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.list-merchants-for-review',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantReviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly state: MerchantStateCode | null },
  ): Promise<Result<{ readonly items: readonly ReviewMerchantRow[] }, MerchantAdminRefusal>> {
    const { market } = context;
    return asActingAdmin<{ readonly items: readonly ReviewMerchantRow[] }, MerchantAdminRefusal>(
      this.deps,
      context,
      'identity.list-merchants-for-review',
      KEYS,
      async () => {
        const items: ReviewMerchantRow[] = [];
        for (const merchant of await this.deps.merchants.listByState(market, input.state)) {
          const { state } = merchant;
          const members = await portalMembers(this.deps, market, state.id);
          const owner = members.find((m) => m.role === 'merchant-owner');
          items.push({
            merchantId: state.id,
            name: state.name,
            state: state.state,
            businessNumber: state.businessNumber,
            contactPhone: state.contactPhone,
            signupSource: state.signupSource,
            declineReason: state.declineReason,
            createdAt: state.createdAt,
            ownerEmail: owner?.account.state.email.typed ?? null,
          });
        }
        return ok({ items });
      },
    );
  }
}

export type ReviewFailure =
  | { readonly code: 'merchant.unknown' }
  | { readonly code: 'merchant.state-invalid' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | MerchantAdminRefusal;

export class ApproveMerchant extends UseCase<
  { readonly merchantId: Id<'Merchant'> },
  { readonly code: 'merchant.approved'; readonly merchantId: Id<'Merchant'> },
  ReviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.approve-merchant',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantReviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly merchantId: Id<'Merchant'> }) {
    const { market } = context;
    return asActingAdmin<
      { readonly code: 'merchant.approved'; readonly merchantId: Id<'Merchant'> },
      ReviewFailure
    >(
      this.deps,
      context,
      'identity.approve-merchant',
      KEYS,
      async () => {
        const now = this.deps.clock.now();
        const merchant = await this.deps.merchants.findById(market, input.merchantId);
        if (merchant === null) return err({ code: 'merchant.unknown' });
        if (!merchant.approve(now).ok) return err({ code: 'merchant.state-invalid' });
        await this.deps.merchants.save(market, merchant);
        for (const owner of activeOwners(
          await portalMembers(this.deps, market, input.merchantId),
        )) {
          await recordMerchantNotice(this.deps, context, owner.account.state.id, 'approved', now);
        }
        await this.deps.audit.record(
          context,
          MerchantReviewedAudit.entry(input.merchantId, {
            before: { state: 'pending-approval' },
            after: { state: 'active' },
          }),
        );
        return ok({ code: 'merchant.approved', merchantId: input.merchantId });
      },
      (value) => ({ merchantId: value.merchantId }),
    );
  }
}

export class DeclineMerchant extends UseCase<
  { readonly merchantId: Id<'Merchant'>; readonly reason: string },
  { readonly code: 'merchant.declined'; readonly merchantId: Id<'Merchant'> },
  ReviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.decline-merchant',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantReviewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly merchantId: Id<'Merchant'>; readonly reason: string },
  ) {
    const { market } = context;
    const reason = input.reason.trim();
    if (reason.length < 1 || reason.length > MAX_DECLINE_REASON) {
      return err({
        code: 'validation.failed' as const,
        fields: [{ path: 'reason', code: 'length' }],
      });
    }
    if (!isWellFormedText(reason) || hasForbiddenFormatting(reason)) {
      return err({
        code: 'validation.failed' as const,
        fields: [{ path: 'reason', code: 'characters' }],
      });
    }
    return asActingAdmin<
      { readonly code: 'merchant.declined'; readonly merchantId: Id<'Merchant'> },
      ReviewFailure
    >(
      this.deps,
      context,
      'identity.decline-merchant',
      KEYS,
      async () => {
        const now = this.deps.clock.now();
        const merchant = await this.deps.merchants.findById(market, input.merchantId);
        if (merchant === null) return err({ code: 'merchant.unknown' });
        const before = merchant.state.state;
        if (!merchant.decline(reason, now).ok) return err({ code: 'merchant.state-invalid' });
        await this.deps.merchants.save(market, merchant);
        for (const member of await portalMembers(this.deps, market, input.merchantId)) {
          if (member.account.isEmailVerified) {
            await recordMerchantNotice(
              this.deps,
              context,
              member.account.state.id,
              'declined',
              now,
            );
          }
        }
        await this.deps.sessions.revokeAllOfMerchant(
          market,
          input.merchantId,
          'merchant-declined',
          now,
        );
        await this.deps.audit.record(
          context,
          MerchantReviewedAudit.entry(input.merchantId, {
            before: { state: before },
            after: { state: 'declined' },
          }),
        );
        return ok({ code: 'merchant.declined', merchantId: input.merchantId });
      },
      (value) => ({ merchantId: value.merchantId }),
    );
  }
}

export interface InviteMerchantOwnerInput {
  readonly merchantId: Id<'Merchant'>;
  /** Personal: never logged or audited. */
  readonly email: string;
  readonly displayName: string;
  readonly origin: string;
}

export type InviteMerchantOwnerFailure =
  ReviewFailure | PortalInvitationRefusal | { readonly code: 'invites.closed' };

export class InviteMerchantOwner extends UseCase<
  InviteMerchantOwnerInput,
  { readonly code: 'invitation.issued'; readonly invitationId: Id<'Invitation'> },
  InviteMerchantOwnerFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.invite-merchant-owner',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantReviewDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: InviteMerchantOwnerInput) {
    type Done = { readonly code: 'invitation.issued'; readonly invitationId: Id<'Invitation'> };
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' as const });
    }
    const email = parseEmailAddress(input.email);
    const name = parseDisplayName(input.displayName);
    if (!email.ok || !name.ok) {
      return err({
        code: 'validation.failed' as const,
        fields: [
          ...(email.ok ? [] : [{ path: 'email', code: 'format' }]),
          ...(name.ok ? [] : [{ path: 'displayName', code: name.error.rule }]),
        ],
      });
    }
    if (this.deps.policy.merchantPortal(market).signUpMode === 'closed') {
      return err({ code: 'invites.closed' as const });
    }
    try {
      return await asActingAdmin<Done, InviteMerchantOwnerFailure>(
        this.deps,
        context,
        'identity.invite-merchant-owner',
        KEYS,
        async () => {
          const merchant = await this.deps.merchants.findById(market, input.merchantId);
          if (merchant === null) return err({ code: 'merchant.unknown' });
          if (!['active', 'pending-approval'].includes(merchant.state.state)) {
            return err({ code: 'merchant.state-invalid' });
          }
          const role = await this.deps.roles.findBySeedCode(market, 'merchant', 'merchant-owner');
          if (role === null) return err({ code: 'access.unavailable' });
          const issued = await issuePortalInvitation(this.deps, context, {
            merchantId: input.merchantId,
            email: email.value,
            roleId: role.state.id,
            invitedByAccountId: actor.accountId,
            origin: input.origin,
          });
          if (!issued.ok) return err(issued.error);
          return ok({ code: 'invitation.issued', invitationId: issued.value.state.id });
        },
        (value) => ({ merchantId: input.merchantId, invitationId: value.invitationId }),
      );
    } catch (error) {
      if (!(error instanceof InvitationAlreadyPendingError)) throw error;
      return err({ code: 'invitation.already-pending' as const });
    }
  }
}

export type ResetPortalSecondFactorFailure =
  | { readonly code: 'merchant.unknown' }
  | { readonly code: 'team.member-unknown' }
  | { readonly code: 'second-factor.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | MerchantAdminRefusal;

/**
 * An admin turns off the second factor of a store's person who lost their app and codes
 * (package 106). Their sessions end, they are mailed, and it is audited.
 */
export class ResetPortalSecondFactor extends UseCase<
  { readonly merchantId: Id<'Merchant'>; readonly email: string },
  { readonly code: 'second-factor.reset' },
  ResetPortalSecondFactorFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.reset-portal-second-factor',
    rule: { kind: 'permissions', allOf: [PORTAL_FACTOR_RESET_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantReviewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly merchantId: Id<'Merchant'>; readonly email: string },
  ) {
    const { market } = context;
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({
        code: 'validation.failed' as const,
        fields: [{ path: 'email', code: 'format' }],
      });
    }
    return asActingAdmin<{ readonly code: 'second-factor.reset' }, ResetPortalSecondFactorFailure>(
      this.deps,
      context,
      'identity.reset-portal-second-factor',
      [PORTAL_FACTOR_RESET_KEY],
      async () => {
        const merchant = await this.deps.merchants.findById(market, input.merchantId);
        if (merchant === null) return err({ code: 'merchant.unknown' });
        const members = await portalMembers(this.deps, market, input.merchantId);
        const member = members.find(
          (m) => m.account.state.email.normalized === email.value.normalized,
        );
        if (member === undefined) return err({ code: 'team.member-unknown' });
        const accountId = member.account.state.id;
        const factor = await this.deps.factors.findByAccount(market, accountId);
        if (factor === null) return err({ code: 'second-factor.unavailable' });
        const now = this.deps.clock.now();
        factor.recordReset(now);
        await this.deps.factors.removeOf(market, accountId);
        const revokedSessions = await this.deps.sessions.revokeAllOf(
          market,
          accountId,
          'second-factor-reset',
          now,
          null,
        );
        await this.deps.challenges.voidAllOf(market, accountId);
        await this.deps.outbox.append(context, factor.pendingEvents);
        await this.deps.audit.record(
          context,
          PortalSecondFactorResetAudit.entry(accountId, {
            after: { active: false, boundSubjectId: input.merchantId, revokedSessions },
          }),
        );
        return ok({ code: 'second-factor.reset' });
      },
      () => ({ merchantId: input.merchantId }),
    );
  }
}

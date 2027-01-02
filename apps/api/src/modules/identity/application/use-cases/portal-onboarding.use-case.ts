import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac-drive/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { MerchantPortalConfig } from '../../../../platform/market-config/merchant-portal-config';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { PORTAL_MERCHANT_REVIEW_KEY, PORTAL_TEAM_MANAGE_KEY } from '../../contracts/portal-keys';
import { Account } from '../../domain/account';
import {
  accountRoleAssigned,
  InvitationAcceptedAudit,
  MerchantSignedUpAudit,
  MerchantVerifiedAudit,
} from '../../domain/audit';
import { parseBusinessNumber } from '../../domain/business-number';
import { parseDisplayName } from '../../domain/display-name';
import { parseEmailAddress } from '../../domain/email-address';
import type { Invitation } from '../../domain/invitation';
import {
  foundMerchantMembership,
  Merchant,
  parseMerchantName,
  parsePhone,
} from '../../domain/merchant';
import {
  checkNewPassword,
  MAX_PASSWORD_BYTES,
  type PasswordRejected,
} from '../../domain/password-policy';
import { RoleAssignment } from '../../domain/role';
import { reservationVerdict } from '../../domain/throttle';
import type { FieldProblem } from '../field-problem';
import {
  discardStaleSignUp,
  recordMerchantNotice,
  requestVerifyLink,
} from '../portal/portal-shared';
import type { AccountRepository } from '../ports/account.repository';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type {
  MerchantMembershipRepository,
  MerchantRepository,
} from '../ports/merchant.repository';
import type { OneTimeLinkRepository } from '../ports/one-time-link.repository';
import type { LinkTokens } from '../ports/link-secrets';
import type { PasswordHasher, PasswordHasherBusy } from '../ports/password-hasher';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';
import type { OpaqueTokens } from '../ports/second-factor-tokens';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';
import { readActingGrants, type ActingGrantDependencies } from '../roles/granting';
import { countMailAttempt } from '../sign-up/mail-attempt';
import { integrationEmailOf } from './create-merchant.use-case';
import type { SignInClient } from './sign-in-courier.use-case';

/** Identity's part of the portal's onboarding (package 106). */
export interface MerchantSignUpInput {
  readonly businessName: string;
  readonly businessNumber: string | null;
  readonly displayName: string;
  /** Personal: never logged or audited, like the name, phone and password. */
  readonly email: string;
  readonly password: string;
  readonly phone: string | null;
  readonly origin: string;
}

/** The one answer for every address (no enumeration). */
export interface MerchantSignUpOutput {
  readonly code: 'verify-email-sent';
}

export type MerchantSignUpFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'sign-up.closed' }
  | PasswordRejected
  | PasswordHasherBusy
  | { readonly code: 'access.unavailable' };

export interface MerchantSignUpDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly merchants: MerchantRepository;
  readonly memberships: MerchantMembershipRepository;
  readonly roles: Pick<RoleRepository, 'findSystemRole' | 'findBySeedCode'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'add'>;
  readonly links: OneTimeLinkRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const ACCEPTED = Object.freeze({ code: 'verify-email-sent' as const });

const signUpOpen = (portal: MerchantPortalConfig): boolean =>
  portal.signUpMode === 'approval' || portal.signUpMode === 'open';

/**
 * An outside store signs itself up (package 106). Rule `anonymous`, in the `approval` and `open`
 * sign-up modes only. The answer is the same whether or not the address has an account: a
 * verified owner is mailed that someone tried; while an unverified one's link lives, nothing
 * changes; once it expired (or the store was declined unverified) the stale sign-up is deleted
 * and this one starts afresh. The password is hashed on every path, so the paths cost alike. A new sign-up creates the store `pending-verification`, its
 * integration account, the owner's unverified account, the membership and the owner's role.
 */
export class MerchantSignUp extends UseCase<
  MerchantSignUpInput,
  MerchantSignUpOutput,
  MerchantSignUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.merchant-sign-up',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('MerchantSignUp');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MerchantSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MerchantSignUpInput,
  ): Promise<Result<MerchantSignUpOutput, MerchantSignUpFailure>> {
    const { market } = context;
    const portal = this.deps.policy.merchantPortal(market);
    if (!signUpOpen(portal)) return err({ code: 'sign-up.closed' });

    const fields: FieldProblem[] = [];
    const name = parseMerchantName(input.businessName);
    if (!name.ok) fields.push({ path: 'businessName', code: name.error.rule });
    const displayName = parseDisplayName(input.displayName);
    if (!displayName.ok) fields.push({ path: 'displayName', code: displayName.error.rule });
    const email = parseEmailAddress(input.email);
    if (!email.ok) fields.push({ path: 'email', code: 'format' });
    let businessNumber: string | null = null;
    if (input.businessNumber !== null && input.businessNumber.trim() !== '') {
      const parsed = parseBusinessNumber(input.businessNumber, portal.businessNumber.kind);
      if (parsed.ok) businessNumber = parsed.value;
      else fields.push({ path: 'businessNumber', code: parsed.error.rule });
    } else if (portal.businessNumberRequired) {
      fields.push({ path: 'businessNumber', code: 'required' });
    }
    let phone: string | null = null;
    if (input.phone !== null && input.phone.trim() !== '') {
      phone = parsePhone(input.phone);
      if (phone === null) fields.push({ path: 'phone', code: 'format' });
    }
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      fields.push({ path: 'password', code: 'length' });
    }
    if (fields.length > 0 || !name.ok || !displayName.ok || !email.ok) {
      return err({ code: 'validation.failed', fields });
    }
    const checked = checkNewPassword(
      input.password,
      this.deps.policy.passwordRules(market),
      { email: email.value.normalized, displayName: displayName.value },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return err(checked.error);
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return err(hashed.error);
    // The integration account's secret, thrown away at once (as an operator's create does).
    const integrationHash = await this.deps.hasher.hash(randomBytes(32).toString('base64url'));
    if (!integrationHash.ok) return err(integrationHash.error);

    let mayMail: boolean;
    try {
      mayMail = await countMailAttempt(
        this.deps,
        context,
        'merchant-user',
        email.value.normalized,
        input.origin,
        this.deps.clock.now(),
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (!mayMail) {
      this.log(context, 'mail-throttled');
      return ok(ACCEPTED);
    }

    const done = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<string, MerchantSignUpFailure>> => {
        const now = this.deps.clock.now();
        const existing = await this.deps.accounts.findByEmail(
          market,
          'merchant-user',
          email.value.normalized,
        );
        if (existing !== null) {
          const accountId = existing.state.id;
          if (existing.isEmailVerified) {
            await recordMerchantNotice(this.deps, context, accountId, 'sign-up-attempted', now);
            return ok('notified');
          }
          // Nobody proved the address yet. While the mailed link lives, a newer sign-up
          // changes nothing, so it cannot take over the pending one; after that the stale
          // sign-up is deleted and this one starts afresh.
          const membership = await this.deps.memberships.findActiveByAccount(market, accountId);
          if (membership === null) return ok('ignored');
          const merchant = await this.deps.merchants.findById(market, membership.merchantId);
          if (merchant === null) return ok('ignored');
          if (merchant.state.state === 'pending-verification') {
            const link = await this.deps.links.findFor(market, accountId, 'verify-email');
            const status = link?.statusAt(now);
            const unsentUntil = merchant.state.createdAt.add({ hours: portal.verifyLinkHours });
            const live =
              status === 'issued' ||
              (status === 'requested' && Temporal.Instant.compare(now, unsentUntil) < 0);
            if (live) return ok('pending');
          }
          if (!(await discardStaleSignUp(this.deps, context, membership.merchantId))) {
            return ok('ignored');
          }
        }

        const system = await this.deps.roles.findSystemRole(market, 'merchant');
        const owner = await this.deps.roles.findBySeedCode(market, 'merchant', 'merchant-owner');
        if (system === null || owner === null) return err({ code: 'access.unavailable' });
        const merchant = Merchant.signUp({
          id: this.deps.ids.next<'Merchant'>(),
          marketId: market.marketId,
          name: name.value,
          businessNumber,
          contactPhone: phone,
          now,
        });
        const merchantId = merchant.state.id;
        await this.deps.merchants.add(market, merchant);

        const integrationAddress = parseEmailAddress(integrationEmailOf(merchantId));
        if (!integrationAddress.ok) throw new Error('MerchantSignUp: integration address');
        const integration = Account.createMerchantIntegration({
          id: this.deps.ids.next<'Account'>(),
          marketId: market.marketId,
          email: integrationAddress.value,
          displayName: name.value,
          passwordHash: integrationHash.value,
          now,
        });
        const account = Account.registerMerchantOwner({
          id: this.deps.ids.next<'Account'>(),
          marketId: market.marketId,
          email: email.value,
          displayName: displayName.value,
          passwordHash: hashed.value,
          now,
        });
        for (const [each, role] of [
          [integration, system],
          [account, owner],
        ] as const) {
          const added = await this.deps.accounts.add(market, each);
          // A concurrent sign-up of the same address: roll back and let the caller retry.
          if (!added.ok) return err({ code: 'access.unavailable' });
          await this.deps.memberships.add(
            market,
            foundMerchantMembership({
              id: this.deps.ids.next<'MerchantMembership'>(),
              marketId: market.marketId,
              accountId: each.state.id,
              merchantId,
              now,
            }),
          );
          const assigned = {
            id: this.deps.ids.next<'RoleAssignment'>(),
            account: {
              id: each.state.id,
              marketId: market.marketId,
              population: each.state.population,
            },
            role,
            now,
          };
          await this.deps.assignments.add(
            market,
            role.isSystem ? RoleAssignment.found(assigned) : RoleAssignment.foundPortal(assigned),
          );
        }
        await requestVerifyLink(this.deps, context, account.state.id, now);
        await this.deps.audit.record(
          context,
          MerchantSignedUpAudit.entry(merchantId, {
            after: {
              state: 'pending-verification',
              accountId: account.state.id,
              boundSubjectId: merchantId,
            },
          }),
        );
        return ok('created');
      },
      { isolation: 'serializable' },
    );
    if (!done.ok) return err(done.error);
    this.log(context, done.value);
    return ok(ACCEPTED);
  }

  /** The outcome code only: never a name or an address. */
  private log(context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: 'identity.merchant-sign-up',
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

export interface VerifyMerchantEmailInput {
  readonly token: string;
  /**
   * The owner's password, set here (security review N1): whoever first signed up with the address
   * chose the sign-up password, so the person who holds the mailbox sets the one that counts.
   * Personal: never logged or audited.
   */
  readonly password: string;
  readonly origin: string;
}

export interface VerifyMerchantEmailOutput {
  readonly code: 'email-verified';
  readonly merchantState: 'active' | 'pending-approval';
}

export type VerifyMerchantEmailFailure =
  | { readonly code: 'link.rejected' }
  | PasswordHasherBusy
  | Extract<ReturnType<typeof checkNewPassword>, { ok: false }>['error']
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

export interface VerifyMerchantEmailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly merchants: MerchantRepository;
  readonly memberships: MerchantMembershipRepository;
  readonly links: OneTimeLinkRepository;
  readonly linkTokens: LinkTokens;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly clock: Clock;
}

/**
 * The owner opens the mailed link (package 106). Rule `anonymous`: the token binds the request.
 * The link is used once; the account is verified and its store becomes `active`, or
 * `pending-approval` in every mode but `open` (a mode tightened since the sign-up still holds).
 * Every refusal is `link.rejected`, counted on `sign-in.origin`.
 */
export class VerifyMerchantEmail extends UseCase<
  VerifyMerchantEmailInput,
  VerifyMerchantEmailOutput,
  VerifyMerchantEmailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.verify-merchant-email',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: VerifyMerchantEmailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: VerifyMerchantEmailInput,
  ): Promise<Result<VerifyMerchantEmailOutput, VerifyMerchantEmailFailure>> {
    const { market } = context;
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      return err({ code: 'validation.failed', fields: [{ path: 'password', code: 'length' }] });
    }
    const tokenHash = this.deps.linkTokens.hashOf(input.token);
    const origin: ThrottleCounter = {
      kind: 'sign-in.origin',
      keyHash: this.deps.keys.origin(market, input.origin),
      accountKey: null,
      rule: this.deps.policy.signInThrottles(market).origin,
    };
    const rejected = { refused: { code: 'link.rejected' as const } };

    // First read: is the link usable, and whose is it (for the password rules)? The password is
    // hashed between the two units, never inside one.
    type Read =
      | { readonly refused: VerifyMerchantEmailFailure }
      | { readonly email: string; readonly displayName: string };
    const read = await this.deps.unitOfWork.run(market, async (): Promise<Result<Read, never>> => {
      const now = this.deps.clock.now();
      const [reservation] = await this.deps.throttles.reserve(market, [origin], now);
      const verdict = reservationVerdict([{ reservation: reservation!, rule: origin.rule }], now);
      if (!verdict.allowed) {
        return ok({
          refused: { code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds },
        });
      }
      const found = await this.usable(context, tokenHash, now);
      if (found === null) return ok(rejected);
      await this.deps.throttles.release(market, [reservation!]);
      return ok({
        email: found.account.state.email!.normalized,
        displayName: found.account.state.displayName ?? '',
      });
    });
    if (!read.ok) return err({ code: 'access.unavailable' });
    if ('refused' in read.value) return err(read.value.refused);
    const checked = checkNewPassword(
      input.password,
      this.deps.policy.passwordRules(market),
      { email: read.value.email, displayName: read.value.displayName },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return err(checked.error);
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return err(hashed.error);

    const done = await this.deps.unitOfWork.run(
      market,
      async (): Promise<
        Result<VerifyMerchantEmailOutput | { readonly refused: VerifyMerchantEmailFailure }, never>
      > => {
        const now = this.deps.clock.now();
        const found = await this.usable(context, tokenHash, now);
        if (found === null) return ok(rejected);
        const { link, account, merchant } = found;
        if (!(await this.deps.links.consume(market, link.state.id, link.state.version, now))) {
          return ok(rejected);
        }
        // The sign-up's password is replaced: only the mailbox's holder knows the new one.
        account.verifyWithPassword(hashed.value, now);
        await this.deps.accounts.save(market, account);
        const needsApproval = this.deps.policy.merchantPortal(market).signUpMode !== 'open';
        if (!merchant.verify(needsApproval, now).ok) throw new Error('VerifyMerchantEmail: state');
        await this.deps.merchants.save(market, merchant);
        const merchantState = needsApproval ? 'pending-approval' : 'active';
        await this.deps.audit.record(
          context,
          MerchantVerifiedAudit.entry(merchant.state.id, {
            after: {
              state: merchantState,
              accountId: account.state.id,
              boundSubjectId: merchant.state.id,
            },
          }),
        );
        return ok({ code: 'email-verified', merchantState });
      },
      { isolation: 'serializable' },
    );
    if (!done.ok) return err({ code: 'access.unavailable' });
    return 'refused' in done.value ? err(done.value.refused) : ok(done.value);
  }

  /** The link, its unverified portal account and its `pending-verification` store, or null. */
  private async usable(context: CallContext, tokenHash: Uint8Array | null, now: Temporal.Instant) {
    const { market } = context;
    const link =
      tokenHash === null ? null : await this.deps.links.findByTokenHash(market, tokenHash);
    if (link === null || !link.usableFor('verify-email', now)) return null;
    const account = await this.deps.accounts.findById(market, link.state.accountId);
    if (account === null || account.state.population !== 'merchant-user') return null;
    if (account.state.email === null) return null;
    const membership = await this.deps.memberships.findActiveByAccount(market, account.state.id);
    if (membership === null) return null;
    const merchant = await this.deps.merchants.findById(market, membership.merchantId);
    if (merchant === null || merchant.state.state !== 'pending-verification') return null;
    return { link, account, merchant };
  }
}

export interface AcceptMerchantInvitationInput {
  readonly token: string;
  readonly displayName: string;
  readonly password: string;
  readonly client: SignInClient;
}

export interface AcceptMerchantInvitationOutput {
  readonly code: 'accepted';
}

export type AcceptMerchantInvitationFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'invitation.rejected' }
  | PasswordRejected
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | PasswordHasherBusy
  | { readonly code: 'access.unavailable' };

export interface AcceptMerchantInvitationDependencies extends ActingGrantDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly invitations: InvitationRepository;
  readonly merchants: MerchantRepository;
  readonly memberships: MerchantMembershipRepository;
  readonly roles: Pick<RoleRepository, 'findById'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'add'>;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly invitationTokens: OpaqueTokens;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const INVITATION_REJECTED = Object.freeze({ code: 'invitation.rejected' as const });

function acceptable(
  invitation: Invitation | null,
  now: Parameters<Invitation['usableAt']>[0],
): invitation is Invitation {
  return (
    invitation !== null &&
    invitation.state.kind === 'merchant-user' &&
    invitation.usableAt(now) &&
    invitation.state.email !== null &&
    invitation.state.merchantId !== null &&
    invitation.state.invitedByAccountId !== null
  );
}

/**
 * An invited person joins a store's team (package 106). Rule `anonymous`: the invitation's token
 * binds the request. In one serializable unit: the invitation still acceptable, the store not
 * suspended or declined, the inviter still able to invite (an admin holding
 * `merchant-portal.merchant.review`, or an owner of that store holding
 * `merchant-portal.team.manage`), and the address not already in a store's team. Then the account
 * (new, or the one that left another team, with the new password), the membership, the role and
 * the invitation accepted. No session opens.
 */
export class AcceptMerchantInvitation extends UseCase<
  AcceptMerchantInvitationInput,
  AcceptMerchantInvitationOutput,
  AcceptMerchantInvitationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.accept-merchant-invitation',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AcceptMerchantInvitationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AcceptMerchantInvitationInput,
  ): Promise<Result<AcceptMerchantInvitationOutput, AcceptMerchantInvitationFailure>> {
    const { market } = context;
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      return err({ code: 'validation.failed', fields: [{ path: 'password', code: 'length' }] });
    }
    if (this.deps.policy.merchantPortal(market).signUpMode === 'closed') {
      return err(INVITATION_REJECTED);
    }
    const tokenHash = this.deps.invitationTokens.hashOf(input.token);
    const origin: ThrottleCounter = {
      kind: 'sign-in.origin',
      keyHash: this.deps.keys.origin(market, input.client.origin),
      accountKey: null,
      rule: this.deps.policy.signInThrottles(market).origin,
    };
    type Read = { readonly wait: number | null; readonly invitation: Invitation | null };
    const read = await this.deps.unitOfWork.run(market, async (): Promise<Result<Read, never>> => {
      const now = this.deps.clock.now();
      const [reservation] = await this.deps.throttles.reserve(market, [origin], now);
      const verdict = reservationVerdict([{ reservation: reservation!, rule: origin.rule }], now);
      if (!verdict.allowed) return ok({ wait: verdict.retryAfterSeconds, invitation: null });
      const invitation =
        tokenHash === null ? null : await this.deps.invitations.findByTokenHash(market, tokenHash);
      if (!acceptable(invitation, now)) return ok({ wait: null, invitation: null });
      await this.deps.throttles.release(market, [reservation!]);
      return ok({ wait: null, invitation });
    });
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value.wait !== null) {
      return err({ code: 'request.throttled', retryAfterSeconds: read.value.wait });
    }
    if (read.value.invitation === null) return err(INVITATION_REJECTED);
    const found = read.value.invitation;

    const displayName = parseDisplayName(input.displayName);
    if (!displayName.ok) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'displayName', code: displayName.error.rule }],
      });
    }
    const checked = checkNewPassword(
      input.password,
      this.deps.policy.passwordRules(market),
      { email: found.state.email!.normalized, displayName: displayName.value },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return err(checked.error);
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return err(hashed.error);

    const closed = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<boolean, never>> => {
        const now = this.deps.clock.now();
        const invitation = await this.deps.invitations.findById(market, found.state.id);
        if (!acceptable(invitation, now)) return ok(false);
        const merchantId = invitation.state.merchantId!;
        const merchant = await this.deps.merchants.findById(market, merchantId);
        if (
          merchant === null ||
          merchant.state.state === 'suspended' ||
          merchant.state.state === 'declined'
        ) {
          return ok(false);
        }
        const role = await this.deps.roles.findById(market, invitation.state.roleId);
        if (role === null || role.state.scope !== 'merchant' || role.state.kind !== 'default') {
          return ok(false);
        }
        if (!(await this.inviterStands(market, invitation.state.invitedByAccountId!, merchantId))) {
          return ok(false);
        }
        const email = invitation.state.email!;
        let account = await this.deps.accounts.findByEmail(
          market,
          'merchant-user',
          email.normalized,
        );
        if (account !== null) {
          if (account.state.status !== 'active') return ok(false);
          const member = await this.deps.memberships.findActiveByAccount(market, account.state.id);
          if (member !== null) {
            // An unverified sign-up elsewhere holds the address; the invitee proved it, so the
            // stale store goes. A store somebody verified keeps its people.
            const stale =
              !account.isEmailVerified &&
              member.merchantId !== merchantId &&
              (await discardStaleSignUp(this.deps, context, member.merchantId));
            if (!stale) return ok(false);
            account = null;
          }
        }
        if (account !== null) {
          account.renewPortalCredential({
            displayName: displayName.value,
            passwordHash: hashed.value,
            verified: true,
            now,
          });
          await this.deps.accounts.save(market, account);
        } else {
          account = Account.acceptInvitation({
            id: this.deps.ids.next<'Account'>(),
            marketId: market.marketId,
            population: 'merchant-user',
            email,
            displayName: displayName.value,
            passwordHash: hashed.value,
            now,
          });
          const added = await this.deps.accounts.add(market, account);
          if (!added.ok) return ok(false);
        }
        const accountId = account.state.id;
        await this.deps.memberships.add(
          market,
          foundMerchantMembership({
            id: this.deps.ids.next<'MerchantMembership'>(),
            marketId: market.marketId,
            accountId,
            merchantId,
            now,
          }),
        );
        await this.deps.assignments.add(
          market,
          RoleAssignment.grant({
            id: this.deps.ids.next<'RoleAssignment'>(),
            account: { id: accountId, marketId: market.marketId, population: 'merchant-user' },
            role,
            assignedBy: invitation.state.invitedByAccountId!,
            now,
          }),
        );
        if (!invitation.accept(accountId, now).ok) {
          throw new Error('AcceptMerchantInvitation: an acceptable invitation refused');
        }
        await this.deps.invitations.save(market, invitation);
        await this.deps.outbox.append(context, invitation.pendingEvents);
        const bound = { accountId, boundSubjectId: invitation.state.id };
        await this.deps.audit.record(
          context,
          InvitationAcceptedAudit.entry(invitation.state.id, {
            after: { kind: 'merchant-user', roleId: role.state.id, ...bound },
          }),
        );
        await this.deps.audit.record(
          context,
          accountRoleAssigned(accountId, {
            ...bound,
            roleId: role.state.id,
            scope: 'merchant',
            founding: false,
          }),
        );
        return ok(true);
      },
      { isolation: 'serializable' },
    );
    if (!closed.ok || !closed.value) return err(INVITATION_REJECTED);
    return ok({ code: 'accepted' });
  }

  /** The inviter may still invite into this store. Read in the closing unit. */
  private async inviterStands(
    market: CallContext['market'],
    inviterId: Id<'Account'>,
    merchantId: Id<'Merchant'>,
  ): Promise<boolean> {
    const inviter = await this.deps.accounts.findById(market, inviterId);
    if (inviter === null || inviter.state.status !== 'active') return false;
    if (inviter.state.population === 'admin') {
      const standing = await readActingGrants(
        this.deps,
        market,
        { accountId: inviterId, population: 'admin' },
        [],
        [PORTAL_MERCHANT_REVIEW_KEY],
      );
      return standing !== null;
    }
    const membership = await this.deps.memberships.findActiveByAccount(market, inviterId);
    if (membership?.merchantId !== merchantId) return false;
    const grant = (await this.deps.grants.grantsOf(market, [inviterId])).get(inviterId) ?? null;
    return this.deps
      .effectiveKeys({ population: 'merchant-user', accountId: inviterId, grant })
      .has(PORTAL_TEAM_MANAGE_KEY);
  }
}

export interface PortalPublicConfig {
  readonly signUpMode: MerchantPortalConfig['signUpMode'];
  readonly businessNumber: {
    readonly kind: MerchantPortalConfig['businessNumber']['kind'];
    readonly required: boolean;
  };
  readonly secondFactor: MerchantPortalConfig['secondFactor'];
}

/** What the sign-up page needs before anyone signs in. Rule `anonymous`: settings only. */
export class ViewPortalConfig extends UseCase<Record<string, never>, PortalPublicConfig, never> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.view-portal-config',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: { readonly policy: IdentityMarketPolicy },
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<PortalPublicConfig, never>> {
    const portal = this.deps.policy.merchantPortal(context.market);
    return Promise.resolve(
      ok({
        signUpMode: portal.signUpMode,
        businessNumber: {
          kind: portal.businessNumber.kind,
          required: portal.businessNumberRequired,
        },
        secondFactor: portal.secondFactor,
      }),
    );
  }
}

/** Grace after a verification link's life before the unverified sign-up is deleted. */
const PURGE_GRACE_HOURS = 24;
/** Sign-ups deleted per run; the hourly job catches up. */
const PURGE_LIMIT = 200;

export interface PurgeStaleSignUpsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly merchants: MerchantRepository;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * Deletes the sign-ups nobody verified (package 106): older than the verification link's life
 * plus a day, with their personal data. Rule `system`: the hourly job.
 */
export class PurgeStaleSignUps extends UseCase<
  Record<string, never>,
  { readonly discarded: number },
  { readonly code: 'access.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.purge-stale-sign-ups',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeStaleSignUpsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly discarded: number }, { readonly code: 'access.unavailable' }>> {
    const { market } = context;
    const hours = this.deps.policy.merchantPortal(market).verifyLinkHours + PURGE_GRACE_HOURS;
    const before = this.deps.clock.now().subtract({ hours });
    const found = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.merchants.listUnverifiedSignUps(market, before, PURGE_LIMIT)),
      { readOnly: true },
    );
    if (!found.ok) return err({ code: 'access.unavailable' });
    let discarded = 0;
    for (const merchantId of found.value) {
      const done = await this.deps.unitOfWork.run(
        market,
        async () => ok(await discardStaleSignUp(this.deps, context, merchantId)),
        { isolation: 'serializable' },
      );
      if (done.ok && done.value) discarded += 1;
    }
    return ok({ discarded });
  }
}

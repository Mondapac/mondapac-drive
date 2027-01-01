import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  PORTAL_ROLE_CODES,
  PORTAL_TEAM_MANAGE_KEY,
  type PortalRoleCode,
} from '../../contracts/portal-keys';
import { InvitationRevokedAudit, MerchantTeamChangedAudit } from '../../domain/audit';
import { parseEmailAddress } from '../../domain/email-address';
import { removeMerchantMembership } from '../../domain/merchant';
import type { FieldProblem } from '../field-problem';
import {
  issuePortalInvitation,
  type PortalInvitationDependencies,
  type PortalInvitationRefusal,
} from '../portal/portal-invitations';
import { activeOwners, portalActor, portalMembers, portalRoleOf } from '../portal/portal-shared';
import type { AccountRepository } from '../ports/account.repository';
import { InvitationAlreadyPendingError } from '../ports/invitation.repository';
import type { MerchantMembershipRepository } from '../ports/merchant.repository';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';

/** The store team of the portal (package 106). Every use case works on the actor's own store. */
export interface PortalTeamDependencies extends PortalInvitationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly memberships: MerchantMembershipRepository;
  readonly roles: Pick<RoleRepository, 'findById' | 'findBySeedCode'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'findByAccount' | 'save' | 'remove'>;
  readonly sessions: SessionRepository;
  readonly records: SignInRecordRepository;
}

export type PortalTeamRefusal = { readonly code: 'access.denied' };

const RULE: AccessDeclaration['rule'] = { kind: 'permissions', allOf: [PORTAL_TEAM_MANAGE_KEY] };
const DENIED = Object.freeze({ code: 'access.denied' as const });
/** No session has it: "the latest success before none" is the latest success. */
const NO_SESSION = '00000000-0000-0000-0000-000000000000' as Id<'Session'>;

export interface ListPortalTeamOutput {
  readonly members: readonly {
    readonly accountId: Id<'Account'>;
    readonly displayName: string;
    readonly email: string;
    readonly role: PortalRoleCode | null;
    readonly state: 'active' | 'disabled' | 'unverified';
    readonly lastSignInAt: Temporal.Instant | null;
  }[];
  readonly invitations: readonly {
    readonly id: Id<'Invitation'>;
    readonly email: string;
    readonly role: PortalRoleCode | null;
    readonly state: 'pending' | 'expired';
    readonly expiresAt: Temporal.Instant | null;
    readonly createdAt: Temporal.Instant;
  }[];
}

export class ListPortalTeam extends UseCase<
  Record<string, never>,
  ListPortalTeamOutput,
  PortalTeamRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.list-portal-team',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalTeamDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ListPortalTeamOutput, PortalTeamRefusal>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<ListPortalTeamOutput, PortalTeamRefusal>> => {
        const now = this.deps.clock.now();
        const members = [];
        for (const member of await portalMembers(this.deps, market, actor.merchantId)) {
          const { state } = member.account;
          members.push({
            accountId: state.id,
            displayName: state.displayName,
            email: state.email.typed,
            role: member.role,
            state:
              state.status !== 'active'
                ? ('disabled' as const)
                : member.account.isEmailVerified
                  ? ('active' as const)
                  : ('unverified' as const),
            lastSignInAt: await this.deps.records.latestSuccessBefore(market, state.id, NO_SESSION),
          });
        }
        const invitations = [];
        for (const invitation of await this.deps.invitations.pendingForMerchant(
          market,
          actor.merchantId,
          200,
        )) {
          const role = await this.deps.roles.findById(market, invitation.state.roleId);
          const status = invitation.statusAt(now);
          invitations.push({
            id: invitation.state.id,
            email: invitation.state.email?.typed ?? '',
            role: PORTAL_ROLE_CODES.find((code) => code === role?.state.seedCode) ?? null,
            state: status === 'expired' ? ('expired' as const) : ('pending' as const),
            expiresAt: invitation.state.expiresAt,
            createdAt: invitation.state.createdAt,
          });
        }
        return ok({ members, invitations });
      },
      { readOnly: true },
    );
  }
}

export interface InviteTeamMemberInput {
  /** Personal: never logged or audited. */
  readonly email: string;
  readonly role: PortalRoleCode;
  readonly origin: string;
}

export type InviteTeamMemberFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'team.already-member' }
  | { readonly code: 'team.full' }
  | { readonly code: 'invites.closed' }
  | { readonly code: 'access.unavailable' }
  | PortalInvitationRefusal
  | PortalTeamRefusal;

export class InviteTeamMember extends UseCase<
  InviteTeamMemberInput,
  { readonly code: 'invitation.issued'; readonly invitationId: Id<'Invitation'> },
  InviteTeamMemberFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.invite-portal-member',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalTeamDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: InviteTeamMemberInput,
  ): Promise<
    Result<
      { readonly code: 'invitation.issued'; readonly invitationId: Id<'Invitation'> },
      InviteTeamMemberFailure
    >
  > {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    const portal = this.deps.policy.merchantPortal(market);
    if (portal.signUpMode === 'closed') return err({ code: 'invites.closed' });
    try {
      return await this.deps.unitOfWork.run(
        market,
        async (): Promise<
          Result<
            { readonly code: 'invitation.issued'; readonly invitationId: Id<'Invitation'> },
            InviteTeamMemberFailure
          >
        > => {
          const role = await this.deps.roles.findBySeedCode(market, 'merchant', input.role);
          if (role === null) return err({ code: 'access.unavailable' });
          const members = await portalMembers(this.deps, market, actor.merchantId);
          if (members.some((m) => m.account.state.email.normalized === email.value.normalized)) {
            return err({ code: 'team.already-member' });
          }
          const pending = await this.deps.invitations.pendingForMerchant(
            market,
            actor.merchantId,
            200,
          );
          const others = pending.filter(
            (i) => i.state.email?.normalized !== email.value.normalized,
          );
          if (members.length + others.length >= portal.maxTeamMembers) {
            return err({ code: 'team.full' });
          }
          const issued = await issuePortalInvitation(this.deps, context, {
            merchantId: actor.merchantId,
            email: email.value,
            roleId: role.state.id,
            invitedByAccountId: actor.accountId,
            origin: input.origin,
          });
          if (!issued.ok) return err(issued.error);
          return ok({ code: 'invitation.issued', invitationId: issued.value.state.id });
        },
        { isolation: 'serializable' },
      );
    } catch (error) {
      if (!(error instanceof InvitationAlreadyPendingError)) throw error;
      return err({ code: 'invitation.already-pending' });
    }
  }
}

export class RevokeTeamInvitation extends UseCase<
  { readonly invitationId: Id<'Invitation'> },
  { readonly code: 'invitation.revoked' },
  { readonly code: 'invitation.unknown' } | PortalTeamRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.revoke-portal-invitation',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalTeamDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly invitationId: Id<'Invitation'> },
  ): Promise<
    Result<
      { readonly code: 'invitation.revoked' },
      { readonly code: 'invitation.unknown' } | PortalTeamRefusal
    >
  > {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<
        Result<{ readonly code: 'invitation.revoked' }, { readonly code: 'invitation.unknown' }>
      > => {
        const invitation = await this.deps.invitations.findById(market, input.invitationId);
        // Another store's invitation is as unknown as a missing one.
        if (
          invitation === null ||
          invitation.state.merchantId !== actor.merchantId ||
          !invitation.revoke(this.deps.clock.now()).ok
        ) {
          return err({ code: 'invitation.unknown' });
        }
        await this.deps.invitations.save(market, invitation);
        await this.deps.outbox.append(context, invitation.pendingEvents);
        await this.deps.audit.record(
          context,
          InvitationRevokedAudit.entry(invitation.state.id, {
            after: { kind: 'merchant-user', roleId: invitation.state.roleId },
          }),
        );
        return ok({ code: 'invitation.revoked' });
      },
    );
  }
}

export type TeamMemberFailure =
  | { readonly code: 'team.member-unknown' }
  | { readonly code: 'team.last-owner' }
  | { readonly code: 'access.unavailable' }
  | PortalTeamRefusal;

export interface ChangeTeamRoleInput {
  readonly accountId: Id<'Account'>;
  readonly role: PortalRoleCode;
}

export class ChangeTeamRole extends UseCase<
  ChangeTeamRoleInput,
  { readonly code: 'team.role-changed' },
  TeamMemberFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.change-portal-role',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalTeamDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ChangeTeamRoleInput,
  ): Promise<Result<{ readonly code: 'team.role-changed' }, TeamMemberFailure>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<{ readonly code: 'team.role-changed' }, TeamMemberFailure>> => {
          const now = this.deps.clock.now();
          const members = await portalMembers(this.deps, market, actor.merchantId);
          const target = members.find((m) => m.account.state.id === input.accountId);
          if (target === undefined) return err({ code: 'team.member-unknown' });
          const owners = activeOwners(members);
          if (
            input.role !== 'merchant-owner' &&
            owners.length === 1 &&
            owners[0]!.account.state.id === input.accountId
          ) {
            return err({ code: 'team.last-owner' });
          }
          const role = await this.deps.roles.findBySeedCode(market, 'merchant', input.role);
          const assignment = await this.deps.assignments.findByAccount(market, input.accountId);
          if (role === null || assignment === null) return err({ code: 'access.unavailable' });
          const changed = assignment.reassign({
            account: {
              id: input.accountId,
              marketId: market.marketId,
              population: 'merchant-user',
            },
            role,
            assignedBy: actor.accountId,
            now,
          });
          if (changed === 'changed') {
            await this.deps.assignments.save(market, assignment);
            await this.deps.outbox.append(context, assignment.pendingEvents);
            await this.deps.audit.record(
              context,
              MerchantTeamChangedAudit.entry(input.accountId, {
                after: { merchantId: actor.merchantId, roleId: role.state.id, removed: false },
              }),
            );
          }
          return ok({ code: 'team.role-changed' });
        },
        { isolation: 'serializable' },
      );
    } catch (error) {
      if (!(error instanceof StaleAggregateError)) throw error;
      return err({ code: 'access.unavailable' });
    }
  }
}

export class RemoveTeamMember extends UseCase<
  { readonly accountId: Id<'Account'> },
  { readonly code: 'team.member-removed' },
  TeamMemberFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.remove-portal-member',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalTeamDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<{ readonly code: 'team.member-removed' }, TeamMemberFailure>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<{ readonly code: 'team.member-removed' }, TeamMemberFailure>> => {
          const now = this.deps.clock.now();
          const members = await portalMembers(this.deps, market, actor.merchantId);
          const target = members.find((m) => m.account.state.id === input.accountId);
          if (target === undefined) return err({ code: 'team.member-unknown' });
          const owners = activeOwners(members);
          if (owners.length === 1 && owners[0]!.account.state.id === input.accountId) {
            return err({ code: 'team.last-owner' });
          }
          const membership = await this.deps.memberships.findActiveByAccount(
            market,
            input.accountId,
          );
          if (membership === null || membership.merchantId !== actor.merchantId) {
            return err({ code: 'team.member-unknown' });
          }
          await this.deps.memberships.save(market, removeMerchantMembership(membership, now));
          const { roleId } = await portalRoleOf(this.deps, market, input.accountId);
          const assignment = await this.deps.assignments.findByAccount(market, input.accountId);
          if (assignment !== null) await this.deps.assignments.remove(market, assignment);
          await this.deps.sessions.revokeAllOf(market, input.accountId, 'team-removed', now, null);
          if (roleId !== null) {
            await this.deps.audit.record(
              context,
              MerchantTeamChangedAudit.entry(input.accountId, {
                after: { merchantId: actor.merchantId, roleId, removed: true },
              }),
            );
          }
          return ok({ code: 'team.member-removed' });
        },
        { isolation: 'serializable' },
      );
    } catch (error) {
      if (!(error instanceof StaleAggregateError)) throw error;
      return err({ code: 'access.unavailable' });
    }
  }
}

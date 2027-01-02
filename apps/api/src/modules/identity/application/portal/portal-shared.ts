import type {
  CallContext,
  Id,
  IdGenerator,
  MarketContext,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { MerchantSignUpDiscardedAudit } from '../../domain/audit';
import type { Account } from '../../domain/account';
import { MerchantNoticeRequested, type MerchantNotice } from '../../domain/events';
import { OneTimeLink } from '../../domain/one-time-link';
import type { AccountRepository } from '../ports/account.repository';
import type {
  MerchantMembershipRepository,
  MerchantRepository,
} from '../ports/merchant.repository';
import type { OneTimeLinkRepository } from '../ports/one-time-link.repository';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';
import { PORTAL_ROLE_CODES, type PortalRoleCode } from '../../contracts/portal-keys';

/** The signed-in portal person and their store, or null for any other actor. */
export function portalActor(
  context: CallContext,
): { readonly accountId: Id<'Account'>; readonly merchantId: Id<'Merchant'> } | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'merchant-user') return null;
  if (actor.merchantId === null) return null;
  return { accountId: actor.accountId, merchantId: actor.merchantId };
}

/** Records, in the caller's unit, that a portal person is to be mailed a notice. */
export async function recordMerchantNotice(
  deps: { readonly outbox: OutboxWriter; readonly ids: IdGenerator },
  context: CallContext,
  accountId: Id<'Account'>,
  notice: MerchantNotice,
  now: Temporal.Instant,
): Promise<void> {
  await deps.outbox.append(context, [
    MerchantNoticeRequested.record({
      aggregateId: deps.ids.next(),
      aggregateVersion: 1,
      occurredAt: now,
      payload: { accountId, notice },
    }),
  ]);
}

/** Requests (or requests again) the account's verification link, in the caller's unit. */
export async function requestVerifyLink(
  deps: {
    readonly links: OneTimeLinkRepository;
    readonly outbox: OutboxWriter;
    readonly ids: IdGenerator;
  },
  context: CallContext,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const found = await deps.links.findFor(market, accountId, 'verify-email');
  let link: OneTimeLink;
  if (found === null) {
    link = OneTimeLink.request({
      id: deps.ids.next<'OneTimeLink'>(),
      marketId: market.marketId,
      accountId,
      purpose: 'verify-email',
      now,
      notify: true,
    });
    await deps.links.add(market, link);
  } else {
    link = found;
    link.requestAgain(now, true);
    await deps.links.save(market, link);
  }
  await deps.outbox.append(context, link.pendingEvents);
}

export interface PortalTeamReadDependencies {
  readonly accounts: Pick<AccountRepository, 'findById'>;
  readonly memberships: Pick<MerchantMembershipRepository, 'activeMembersOf'>;
  readonly roles: Pick<RoleRepository, 'findById'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'findByAccount'>;
}

export interface PortalMember {
  readonly account: Account;
  readonly roleId: Id<'Role'> | null;
  readonly role: PortalRoleCode | null;
}

/** The portal role of an account, read in the caller's unit. */
export async function portalRoleOf(
  deps: Pick<PortalTeamReadDependencies, 'roles' | 'assignments'>,
  market: MarketContext,
  accountId: Id<'Account'>,
): Promise<{ readonly roleId: Id<'Role'> | null; readonly role: PortalRoleCode | null }> {
  const assignment = await deps.assignments.findByAccount(market, accountId);
  if (assignment === null) return { roleId: null, role: null };
  const role = await deps.roles.findById(market, assignment.state.roleId);
  const code = role?.state.seedCode ?? null;
  return {
    roleId: assignment.state.roleId,
    role: PORTAL_ROLE_CODES.find((candidate) => candidate === code) ?? null,
  };
}

/** The people of a store: its members without the integration account the API keys act as. */
export async function portalMembers(
  deps: PortalTeamReadDependencies,
  market: MarketContext,
  merchantId: Id<'Merchant'>,
): Promise<PortalMember[]> {
  const members: PortalMember[] = [];
  for (const accountId of await deps.memberships.activeMembersOf(market, merchantId)) {
    const account = await deps.accounts.findById(market, accountId);
    if (account === null || account.state.population !== 'merchant-user') continue;
    members.push({ account, ...(await portalRoleOf(deps, market, accountId)) });
  }
  return members;
}

/** The owners who could still sign in: what the last-owner rule counts. */
export const activeOwners = (members: readonly PortalMember[]): PortalMember[] =>
  members.filter(
    (member) =>
      member.role === 'merchant-owner' &&
      member.account.state.status === 'active' &&
      member.account.isEmailVerified,
  );

/**
 * Deletes a sign-up nobody verified, in the caller's unit, and audits it. False, and nothing
 * deleted, when the store is not one ({@link MerchantRepository.discardSignUp}).
 */
export async function discardStaleSignUp(
  deps: {
    readonly merchants: Pick<MerchantRepository, 'findById' | 'discardSignUp'>;
    readonly audit: AuditWriter;
  },
  context: CallContext,
  merchantId: Id<'Merchant'>,
): Promise<boolean> {
  const { market } = context;
  const merchant = await deps.merchants.findById(market, merchantId);
  if (merchant === null || !(await deps.merchants.discardSignUp(market, merchantId))) return false;
  await deps.audit.record(
    context,
    MerchantSignUpDiscardedAudit.entry(merchantId, {
      after: { state: merchant.state.state, boundSubjectId: merchantId },
    }),
  );
  return true;
}

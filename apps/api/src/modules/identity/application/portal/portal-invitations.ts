import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { InvitationIssuedAudit, InvitationRevokedAudit } from '../../domain/audit';
import type { EmailAddress } from '../../domain/email-address';
import { Invitation } from '../../domain/invitation';
import { reserveInvitationMail } from '../invitations/invitation-mail-budget';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';

export interface PortalInvitationDependencies {
  readonly invitations: InvitationRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export type PortalInvitationRefusal =
  | { readonly code: 'invitation.already-pending' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number };

/**
 * Issues a `merchant-user` invitation in the caller's unit (package 106): the mail counted, then
 * one pending invitation per address. An earlier one of the same store is replaced (so inviting
 * again sends a new link); another store's is replaced only once it is stale.
 */
export async function issuePortalInvitation(
  deps: PortalInvitationDependencies,
  context: CallContext,
  input: {
    readonly merchantId: Id<'Merchant'>;
    readonly email: EmailAddress;
    readonly roleId: Id<'Role'>;
    readonly invitedByAccountId: Id<'Account'>;
    readonly origin: string;
  },
): Promise<Result<Invitation, PortalInvitationRefusal>> {
  const { market } = context;
  const now = deps.clock.now();
  const lifetime = deps.policy.invitationLifetimeMinutes(market, 'merchant-user')!;
  const budget = await reserveInvitationMail(
    deps,
    market,
    'merchant-user',
    input.email.normalized,
    input.origin,
    now,
  );
  if (!budget.allowed) {
    return err({ code: 'request.throttled', retryAfterSeconds: budget.retryAfterSeconds });
  }
  const pending = await deps.invitations.findPendingFor(
    market,
    'merchant-user',
    input.email.normalized,
  );
  if (pending !== null) {
    if (pending.state.merchantId !== input.merchantId && !pending.replaceableAt(now, lifetime)) {
      return err({ code: 'invitation.already-pending' });
    }
    pending.revoke(now);
    await deps.invitations.save(market, pending);
    await deps.outbox.append(context, pending.pendingEvents);
    await deps.audit.record(
      context,
      InvitationRevokedAudit.entry(pending.state.id, {
        after: { kind: pending.state.kind, roleId: pending.state.roleId },
      }),
    );
  }
  const invitation = Invitation.issue({
    id: deps.ids.next<'Invitation'>(),
    marketId: market.marketId,
    kind: 'merchant-user',
    email: input.email,
    merchantId: input.merchantId,
    roleId: input.roleId,
    invitedByAccountId: input.invitedByAccountId,
    now,
  });
  await deps.invitations.add(market, invitation);
  await deps.outbox.append(context, invitation.pendingEvents);
  await deps.audit.record(
    context,
    InvitationIssuedAudit.entry(invitation.state.id, {
      after: { kind: 'merchant-user', roleId: input.roleId },
    }),
  );
  return ok(invitation);
}

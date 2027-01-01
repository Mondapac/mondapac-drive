import { Badge, CARD_TABLE, Card, LoadError } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { serverGet } from '../server/server-fetch.ts';
import { formatInstant } from '../shared/format.ts';
import { portalRole } from './roles.ts';
import { InviteMemberButton, MemberActions, RevokeInvitation } from './team.tsx';
import type { MerchantSession, Team } from './types.ts';

export async function TeamView({ session }: { readonly session: MerchantSession }) {
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = await getTimeZone();
  const read = await serverGet<Team>('merchant-portal/team');
  if (read.kind !== 'ok') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { members, invitations } = read.body;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <InviteMemberButton csrfToken={session.csrfToken} />
      </div>
      <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('merchantPortal.team.caption')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {(['member', 'role', 'last-sign-in', 'actions'] as const).map((key) => (
                <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                  {t(`merchantPortal.team.column.${key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {members.map((member) => {
              const role = portalRole(member.role);
              const who = member.displayName ?? member.email;
              return (
                <tr key={member.accountId} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} break-all`}>
                    <span className="font-medium">{who}</span>
                    <span className="block text-sm text-fg-muted">{member.email}</span>
                  </td>
                  <td
                    className={CARD_TABLE.labelled}
                    data-label={t('merchantPortal.team.column.role')}
                  >
                    {t(`merchantPortal.team.roles.${role}`)}
                    {member.state === 'active' ? null : (
                      <span className="ms-2">
                        <Badge tone="neutral">
                          {t(
                            `merchantPortal.team.${member.state === 'unverified' ? 'unverified' : 'off'}`,
                          )}
                        </Badge>
                      </span>
                    )}
                  </td>
                  <td
                    className={CARD_TABLE.labelled}
                    data-label={t('merchantPortal.team.column.last-sign-in')}
                  >
                    {member.lastSignInAt === null
                      ? t('merchantPortal.team.never')
                      : formatInstant(member.lastSignInAt, locale, zone)}
                  </td>
                  <td
                    className={CARD_TABLE.labelled}
                    data-label={t('merchantPortal.team.column.actions')}
                  >
                    {member.accountId === session.accountId ? (
                      <span className="text-fg-muted">{t('merchantPortal.team.you')}</span>
                    ) : (
                      <MemberActions
                        accountId={member.accountId}
                        who={who}
                        role={role}
                        csrfToken={session.csrfToken}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Card title={t('merchantPortal.team.pending')}>
        {invitations.length === 0 ? (
          <p className="text-fg-muted">{t('merchantPortal.team.no-pending')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {invitations.map((invitation) => {
              const id = invitation.invitationId ?? invitation.id ?? '';
              return (
                <li key={id} className="flex flex-wrap items-center justify-between gap-3">
                  <span className="break-all">
                    {invitation.email}
                    <span className="block text-sm text-fg-muted">
                      {t(`merchantPortal.team.roles.${portalRole(invitation.role)}`)}
                      {invitation.state === 'expired'
                        ? `, ${t('merchantPortal.team.expired')}`
                        : ''}
                      {invitation.state === 'expired' ||
                      invitation.expiresAt === undefined ||
                      invitation.expiresAt === null
                        ? ''
                        : `, ${t('merchantPortal.team.expires', {
                            when: formatInstant(invitation.expiresAt, locale, zone),
                          })}`}
                    </span>
                  </span>
                  <RevokeInvitation
                    id={id}
                    email={invitation.email}
                    csrfToken={session.csrfToken}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

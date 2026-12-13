import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DriversTable } from '../../../../src/agents/agent-sections.tsx';
import { PortalPage } from '../../../../src/agents/portal-page.tsx';
import type { Referral } from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.drivers.title') };
}

/** The drivers I recruited: progress toward qualifying, status and when the commission ends. */
export default async function AgentDriversPage() {
  const t = await getTranslations();
  return (
    <PortalPage
      activeId="drivers"
      title={t('portal.drivers.title')}
      intro={t('portal.drivers.intro')}
      render={async (session) => {
        const read = await serverGet<{ readonly items: readonly Referral[] }>('agents/me/drivers');
        if (read.kind === 'signed-out') redirect('/agent/session-ended');
        return read.kind === 'ok' ? (
          <DriversTable
            referrals={read.body.items}
            otherAgents={[]}
            canManage={false}
            csrfToken={session.csrfToken}
          />
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        );
      }}
    />
  );
}

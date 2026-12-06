import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { monthsUpTo, todayIn } from '../../../../src/agents/days.ts';
import { EarningsTable } from '../../../../src/agents/earnings-table.tsx';
import { PortalPage } from '../../../../src/agents/portal-page.tsx';
import type { EarningsPeriod } from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.earnings.title') };
}

/** My earnings, month by month, over the last twelve months. */
export default async function AgentEarningsPage() {
  const t = await getTranslations();
  return (
    <PortalPage
      activeId="earnings"
      title={t('portal.earnings.title')}
      intro={t('portal.earnings.intro')}
      render={async (session) => {
        const { from, to } = monthsUpTo(todayIn(session.timezone, new Date()), 12);
        const read = await serverGet<{ readonly periods: readonly EarningsPeriod[] }>(
          `agents/me/earnings?from=${from}&to=${to}`,
        );
        if (read.kind === 'signed-out') redirect('/agent/session-ended');
        return read.kind === 'ok' ? (
          <EarningsTable periods={read.body.periods} />
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        );
      }}
    />
  );
}

import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { StatementsTable } from '../../../../src/agents/agent-sections.tsx';
import { PortalPage } from '../../../../src/agents/portal-page.tsx';
import type { Page, StatementSummary } from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.statements.title') };
}

/** My statements, newest first: month, total and whether it was approved or paid. */
export default async function AgentStatementsPage() {
  const t = await getTranslations();
  return (
    <PortalPage
      activeId="statements"
      title={t('portal.statements.title')}
      intro={t('portal.statements.intro')}
      render={async (session) => {
        const read = await serverGet<Page<StatementSummary>>('agents/me/statements?limit=50');
        if (read.kind === 'signed-out') redirect('/agent/session-ended');
        return read.kind === 'ok' ? (
          <StatementsTable
            statements={read.body.items}
            href={(id) => `/agent/statements/${id}`}
            canSettle={false}
            emptySize="card"
            csrfToken={session.csrfToken}
          />
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        );
      }}
    />
  );
}

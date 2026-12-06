import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { IssueCodeButton } from '../../../../src/agents/agent-forms.tsx';
import { CodesTable } from '../../../../src/agents/codes-table.tsx';
import { HubPage } from '../../../../src/agents/hub-page.tsx';
import { AGENT_PERMISSION, type CodeSummary, type Page } from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.codes.title') };
}

/** Verification codes (protected agents.codes.issue): issue one, see and revoke open ones. */
export default async function AgentCodesPage() {
  const t = await getTranslations();
  return (
    <HubPage
      tab="codes"
      needs={AGENT_PERMISSION.codesIssue}
      title={t('agents.codes.title')}
      intro={t('agents.codes.intro')}
      actions={(session) => <IssueCodeButton csrfToken={session.csrfToken} />}
      render={async (session) => {
        const codes = await serverGet<Page<CodeSummary>>('agents/admin/codes?limit=100');
        if (codes.kind === 'signed-out') redirect('/session-ended');
        return codes.kind === 'ok' ? (
          <CodesTable codes={codes.body.items} canRevoke csrfToken={session.csrfToken} />
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        );
      }}
    />
  );
}

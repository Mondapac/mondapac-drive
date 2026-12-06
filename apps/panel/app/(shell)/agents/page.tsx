import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { IssueCodeButton } from '../../../src/agents/agent-forms.tsx';
import { AgentsTable } from '../../../src/agents/agents-table.tsx';
import { HubPage } from '../../../src/agents/hub-page.tsx';
import { cursorParam } from '../../../src/agents/reads.ts';
import {
  AGENT_PERMISSION,
  AGENT_STATUSES,
  type AgentStatus,
  type AgentSummary,
  type Page,
} from '../../../src/agents/types.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.title') };
}

const FILTERS = ['all', ...AGENT_STATUSES] as const;

/** Agents (marketers): status, rate, referred shops and this month's accruals, 50 a page. */
export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const params = await searchParams;
  const status = FILTERS.find((value) => value === params.status) ?? 'all';
  const cursor = cursorParam(params.cursor);
  return (
    <HubPage
      tab="agents"
      needs={AGENT_PERMISSION.view}
      title={t('agents.title')}
      intro={t('agents.intro')}
      actions={(session) =>
        session.permissionKeys.includes(AGENT_PERMISSION.codesIssue) ? (
          <IssueCodeButton csrfToken={session.csrfToken} />
        ) : null
      }
      render={async () => {
        const query = new URLSearchParams({ limit: '50' });
        if (status !== 'all') query.set('status', status);
        if (cursor !== null) query.set('cursor', cursor);
        const list = await serverGet<Page<AgentSummary>>(`agents/admin/agents?${query}`);
        if (list.kind === 'signed-out') redirect('/session-ended');
        const href = (next: AgentStatus | 'all', at: string | null = null) => {
          const q = new URLSearchParams();
          if (next !== 'all') q.set('status', next);
          if (at !== null) q.set('cursor', at);
          const text = q.toString();
          return text === '' ? '/agents' : `/agents?${text}`;
        };
        return (
          <>
            <div className="mb-4">
              <Tabs
                label={t('agents.filter.label')}
                activeId={status}
                items={FILTERS.map((id) => ({
                  id,
                  href: href(id),
                  label: t(`agents.filter.${id}`),
                }))}
              />
            </div>
            {list.kind === 'ok' ? (
              <>
                <AgentsTable agents={list.body.items} />
                <p className="mt-4 flex gap-4">
                  {cursor === null ? null : (
                    <a
                      className="inline-flex min-h-12 items-center text-link underline"
                      href={href(status)}
                    >
                      {t('agents.page.first')}
                    </a>
                  )}
                  {list.body.nextCursor === null ? null : (
                    <a
                      className="inline-flex min-h-12 items-center text-link underline"
                      href={href(status, list.body.nextCursor)}
                    >
                      {t('agents.page.next')}
                    </a>
                  )}
                </p>
              </>
            ) : (
              <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
            )}
          </>
        );
      }}
    />
  );
}

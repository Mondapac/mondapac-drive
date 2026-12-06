import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ClosePeriodButton } from '../../../../src/agents/agent-forms.tsx';
import { StatementsTable } from '../../../../src/agents/agent-sections.tsx';
import { monthBefore, todayIn } from '../../../../src/agents/days.ts';
import { HubPage } from '../../../../src/agents/hub-page.tsx';
import { agentNames, allAgents, cursorParam } from '../../../../src/agents/reads.ts';
import {
  AGENT_PERMISSION,
  type Page,
  type StatementSummary,
} from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.statements.title') };
}

const FILTERS = ['accrued', 'approved', 'paid', 'all'] as const;

/**
 * Every agent's statements, by status (accrued first: what waits for approval). Settlers close a
 * month into statements, approve and record payment (protected agents.statement.settle).
 */
export default async function AgentStatementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const params = await searchParams;
  const status = FILTERS.find((value) => value === params.status) ?? 'accrued';
  const cursor = cursorParam(params.cursor);
  const href = (next: string, at: string | null = null) => {
    const q = new URLSearchParams({ status: next });
    if (at !== null) q.set('cursor', at);
    return `/agents/statements?${q}`;
  };
  return (
    <HubPage
      tab="statements"
      needs={AGENT_PERMISSION.view}
      title={t('agents.statements.title')}
      intro={t('agents.statements.intro')}
      actions={(session) =>
        session.permissionKeys.includes(AGENT_PERMISSION.statementSettle) ? (
          <ClosePeriodButton
            lastMonth={monthBefore(todayIn(session.timezone, new Date()))}
            csrfToken={session.csrfToken}
          />
        ) : null
      }
      render={async (session, keys) => {
        const query = new URLSearchParams({ limit: '50' });
        if (status !== 'all') query.set('status', status);
        if (cursor !== null) query.set('cursor', cursor);
        const [list, agents] = await Promise.all([
          serverGet<Page<StatementSummary>>(`agents/admin/statements?${query}`),
          allAgents(),
        ]);
        if (list.kind === 'signed-out') redirect('/session-ended');
        return (
          <>
            <div className="mb-4">
              <Tabs
                label={t('agents.statements.filter')}
                activeId={status}
                items={FILTERS.map((id) => ({
                  id,
                  href: href(id),
                  label: t(`agents.statements.filter-${id}`),
                }))}
              />
            </div>
            {list.kind === 'ok' ? (
              <>
                <StatementsTable
                  statements={list.body.items}
                  href={(id) => `/agents/statements/${id}`}
                  canSettle={keys.has(AGENT_PERMISSION.statementSettle)}
                  csrfToken={session.csrfToken}
                  agentNames={agentNames(agents)}
                  emptySize="card"
                />
                {list.body.nextCursor === null ? null : (
                  <p className="mt-4">
                    <a
                      className="inline-flex min-h-12 items-center text-link underline"
                      href={href(status, list.body.nextCursor)}
                    >
                      {t('agents.page.next')}
                    </a>
                  </p>
                )}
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

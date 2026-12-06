import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { HubPage } from '../../../../src/agents/hub-page.tsx';
import { LiveRefresh } from '../../../../src/agents/live-refresh.tsx';
import { agentNames, allAgents, cursorParam } from '../../../../src/agents/reads.ts';
import { ThreadsTable } from '../../../../src/agents/threads-table.tsx';
import {
  AGENT_PERMISSION,
  type ConversationThread,
  type Page,
} from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.inbox.title') };
}

const FILTERS = ['open', 'all'] as const;

/** Conversations with agents, latest first; "Open issues" lists threads with an open flag. */
export default async function AgentInboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const params = await searchParams;
  const show = FILTERS.find((value) => value === params.show) ?? 'open';
  const cursor = cursorParam(params.cursor);
  const href = (next: string, at: string | null = null) => {
    const q = new URLSearchParams({ show: next });
    if (at !== null) q.set('cursor', at);
    return `/agents/inbox?${q}`;
  };
  return (
    <HubPage
      tab="inbox"
      needs={AGENT_PERMISSION.conversationReply}
      title={t('agents.inbox.title')}
      intro={t('agents.inbox.intro')}
      render={async (_session, keys) => {
        const query = new URLSearchParams({ limit: '50' });
        if (show === 'open') query.set('flag', 'open');
        if (cursor !== null) query.set('cursor', cursor);
        const [list, agents] = await Promise.all([
          serverGet<Page<ConversationThread>>(`agents/admin/threads?${query}`),
          keys.has(AGENT_PERMISSION.view) ? allAgents() : Promise.resolve(null),
        ]);
        if (list.kind === 'signed-out') redirect('/session-ended');
        return (
          <>
            <LiveRefresh stream="agents/admin/stream" />
            <div className="mb-4">
              <Tabs
                label={t('agents.inbox.filter')}
                activeId={show}
                items={FILTERS.map((id) => ({
                  id,
                  href: href(id),
                  label: t(`agents.inbox.filter-${id}`),
                }))}
              />
            </div>
            {list.kind === 'ok' ? (
              <>
                <ThreadsTable
                  threads={list.body.items}
                  base="/agents/inbox"
                  agentNames={agentNames(agents)}
                  emptySize="card"
                />
                {list.body.nextCursor === null ? null : (
                  <p className="mt-4">
                    <a
                      className="inline-flex min-h-12 items-center text-link underline"
                      href={href(show, list.body.nextCursor)}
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

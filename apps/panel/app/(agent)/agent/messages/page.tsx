import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { StartThreadButton } from '../../../../src/agents/agent-forms.tsx';
import { LiveRefresh } from '../../../../src/agents/live-refresh.tsx';
import { PortalPage } from '../../../../src/agents/portal-page.tsx';
import { ThreadsTable } from '../../../../src/agents/threads-table.tsx';
import type { ConversationThread, Page, Referral } from '../../../../src/agents/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.messages.title') };
}

/** My conversations with the Mondapac team, latest first, and a new one. */
export default async function AgentMessagesPage() {
  const t = await getTranslations();
  return (
    <PortalPage
      activeId="messages"
      title={t('portal.messages.title')}
      intro={t('portal.messages.intro')}
      render={async (session) => {
        const [threads, shops] = await Promise.all([
          serverGet<Page<ConversationThread>>('agents/me/threads?limit=50'),
          serverGet<{ readonly items: readonly Referral[] }>('agents/me/shops'),
        ]);
        if (threads.kind === 'signed-out') redirect('/agent/session-ended');
        const active =
          shops.kind === 'ok'
            ? shops.body.items.filter((row) => row.endedAt === null).map((row) => row.shopId)
            : [];
        return (
          <div className="flex flex-col gap-4">
            <LiveRefresh stream="agents/me/stream" />
            <div>
              <StartThreadButton
                path="agents/me/threads"
                shops={active}
                csrfToken={session.csrfToken}
                variant="primary"
              />
            </div>
            {threads.kind === 'ok' ? (
              <ThreadsTable threads={threads.body.items} base="/agent/messages" emptySize="card" />
            ) : (
              <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
            )}
          </div>
        );
      }}
    />
  );
}

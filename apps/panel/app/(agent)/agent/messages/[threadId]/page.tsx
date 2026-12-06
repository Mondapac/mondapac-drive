import { LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PortalPage } from '../../../../../src/agents/portal-page.tsx';
import { pathId, threadMessages } from '../../../../../src/agents/reads.ts';
import { ThreadView } from '../../../../../src/agents/thread-view.tsx';
import type { ConversationThread, IssueFlag } from '../../../../../src/agents/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.messages.thread-title') };
}

/** One of my conversations: messages both ways, and issue flags I raised or the team raised. */
export default async function AgentThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const id = pathId((await params).threadId);
  if (id === null) notFound();
  const t = await getTranslations();
  return (
    <PortalPage
      activeId="messages"
      title={t('portal.messages.thread-title')}
      render={async (session, me) => {
        const [read, messages] = await Promise.all([
          serverGet<{ readonly thread: ConversationThread; readonly flags: readonly IssueFlag[] }>(
            `agents/me/threads/${id}`,
          ),
          threadMessages('agents/me', id),
        ]);
        if (read.kind === 'signed-out' || messages === 'signed-out')
          redirect('/agent/session-ended');
        if (read.kind === 'not-found') notFound();
        if (read.kind !== 'ok' || messages === null) {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        return (
          <ThreadView
            side="agent"
            thread={read.body.thread}
            flags={read.body.flags}
            messages={messages}
            selfAccountId={session.accountId}
            names={{}}
            back={{ href: '/agent/messages', label: t('portal.messages.back') }}
            csrfToken={session.csrfToken}
            canWrite={me.status === 'active'}
          />
        );
      }}
    />
  );
}

import { LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { HubPage } from '../../../../../src/agents/hub-page.tsx';
import {
  adminNames,
  agentNames,
  allAgents,
  pathId,
  threadMessages,
} from '../../../../../src/agents/reads.ts';
import { ThreadView } from '../../../../../src/agents/thread-view.tsx';
import {
  AGENT_PERMISSION,
  type ConversationThread,
  type IssueFlag,
} from '../../../../../src/agents/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.inbox.thread-title') };
}

/** One conversation with an agent: flags to work and messages both ways. */
export default async function AgentThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const id = pathId((await params).threadId);
  if (id === null) notFound();
  const t = await getTranslations();
  return (
    <HubPage
      tab={null}
      activeId="agent-inbox"
      needs={AGENT_PERMISSION.conversationReply}
      title={t('agents.inbox.thread-title')}
      render={async (session, keys) => {
        const [read, messages, agents, admins] = await Promise.all([
          serverGet<{ readonly thread: ConversationThread; readonly flags: readonly IssueFlag[] }>(
            `agents/admin/threads/${id}`,
          ),
          threadMessages('agents/admin', id),
          keys.has(AGENT_PERMISSION.view) ? allAgents() : Promise.resolve(null),
          adminNames(keys),
        ]);
        if (read.kind === 'signed-out' || messages === 'signed-out') redirect('/session-ended');
        if (read.kind === 'not-found') notFound();
        if (read.kind !== 'ok' || messages === null) {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        const { thread, flags } = read.body;
        const names: Record<string, string> = Object.fromEntries(admins);
        // An agent's messages carry the agent's account id: name them from the agents list.
        for (const agent of agents ?? []) {
          if (agent.agentId === thread.agentId && agent.displayName !== null)
            names[agent.accountId] = agent.displayName;
        }
        const agentName = agentNames(agents).get(thread.agentId);
        return (
          <ThreadView
            side="admin"
            thread={thread}
            flags={flags}
            messages={messages}
            selfAccountId={session.accountId}
            names={names}
            back={{
              href: '/agents/inbox',
              label:
                agentName === undefined
                  ? t('agents.inbox.back')
                  : t('agents.inbox.back-with', { name: agentName }),
            }}
            csrfToken={session.csrfToken}
            canWrite
          />
        );
      }}
    />
  );
}

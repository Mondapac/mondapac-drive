import { BackLink, Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { RaiseFlagButton } from './agent-forms.tsx';
import { Composer, MessageList } from './conversation.tsx';
import { FlagsList } from './flags-list.tsx';
import { LiveRefresh } from './live-refresh.tsx';
import type { ConversationMessage, ConversationThread, IssueFlag } from './types.ts';

/**
 * One conversation for either side: the subject (and shop), the issue flags, the messages and
 * the composer. Admins work the flags; agents raise them and read their state. The page keeps
 * itself current through the side's event stream, else by polling.
 */
export async function ThreadView({
  side,
  thread,
  flags,
  messages,
  selfAccountId,
  names,
  back,
  csrfToken,
  canWrite,
}: {
  readonly side: 'admin' | 'agent';
  readonly thread: ConversationThread;
  readonly flags: readonly IssueFlag[];
  readonly messages: readonly ConversationMessage[];
  readonly selfAccountId: string;
  readonly names: Readonly<Record<string, string>>;
  readonly back: { readonly href: string; readonly label: string };
  readonly csrfToken: string;
  /** False for a suspended agent: reading only. */
  readonly canWrite: boolean;
}) {
  const t = await getTranslations('agents');
  const base = side === 'admin' ? 'agents/admin' : 'agents/me';
  return (
    <div className="flex flex-col gap-6">
      <LiveRefresh stream={`${base}/stream`} />
      <BackLink href={back.href} label={back.label} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="break-words text-xl font-semibold">{thread.subject}</h2>
          {thread.shopId === null ? null : (
            <p className="break-all text-sm text-fg-muted">
              {t('threads.about-shop', { shop: thread.shopId })}
            </p>
          )}
        </div>
        {canWrite ? (
          <RaiseFlagButton base={base} threadId={thread.threadId} csrfToken={csrfToken} />
        ) : null}
      </div>
      <section className="flex flex-col gap-3" aria-labelledby="flags-heading">
        <h3 id="flags-heading" className="text-lg font-semibold">
          {t('flags.title')}
        </h3>
        <FlagsList
          flags={flags}
          side={side}
          canHandle={side === 'admin' && canWrite}
          csrfToken={csrfToken}
        />
      </section>
      <section className="flex flex-col gap-3" aria-labelledby="messages-heading">
        <h3 id="messages-heading" className="text-lg font-semibold">
          {t('messages.title')}
        </h3>
        <MessageList
          messages={messages}
          me={side}
          selfAccountId={selfAccountId}
          names={names}
          fallback={{ admin: t('messages.team'), agent: t('messages.agent') }}
        />
        {canWrite ? (
          <Card>
            <Composer path={`${base}/threads/${thread.threadId}/messages`} csrfToken={csrfToken} />
          </Card>
        ) : (
          <p className="text-fg-muted">{t('messages.read-only')}</p>
        )}
      </section>
    </div>
  );
}

import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import { shortInstant } from '../shared/format.ts';
import { UUID, type ConversationThread } from './types.ts';

/**
 * Conversation threads, latest first: who, the subject, open flags and unread messages. `base`
 * is the page that shows one thread (`/agents/inbox` for admins, `/agent/messages` for agents).
 */
export async function ThreadsTable({
  threads,
  base,
  agentNames,
  emptySize = 'compact',
}: {
  readonly threads: readonly ConversationThread[];
  /** `card` when the table sits right under the page's h1, `compact` under a section's h2. */
  readonly emptySize?: 'card' | 'compact';
  readonly base: string;
  /** Agent names by agent id: given on the admin side only, where the column shows. */
  readonly agentNames?: ReadonlyMap<string, string>;
}) {
  const showAgent = agentNames !== undefined;
  const t = await getTranslations('agents');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (threads.length === 0) {
    return (
      <EmptyState
        icon="check"
        title={t('threads.empty.title')}
        body={t('threads.empty.body')}
        size={emptySize}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('threads.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.subject')}
            </th>
            {showAgent ? (
              <th scope="col" className="px-4 py-3 font-medium">
                {t('label.agent')}
              </th>
            ) : null}
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.flags')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.last-message')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {threads.map((thread) => (
            <tr key={thread.threadId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                {UUID.test(thread.threadId) ? (
                  <a
                    className="inline-flex min-h-12 items-center break-words font-medium text-link underline"
                    href={`${base}/${thread.threadId.toLowerCase()}`}
                  >
                    {thread.subject}
                  </a>
                ) : (
                  <span className="font-medium">{thread.subject}</span>
                )}
                {thread.unread > 0 ? (
                  <div>
                    <Badge tone="info">{t('threads.unread', { count: thread.unread })}</Badge>
                  </div>
                ) : null}
              </td>
              {showAgent ? (
                <td className={CARD_TABLE.labelled} data-label={t('label.agent')}>
                  {agentNames?.get(thread.agentId) ?? t('threads.unknown-agent')}
                </td>
              ) : null}
              <td className={CARD_TABLE.labelled} data-label={t('label.flags')}>
                {thread.openFlags > 0 ? (
                  <Badge tone="critical">
                    {t('threads.open-flags', { count: thread.openFlags })}
                  </Badge>
                ) : (
                  <span className="text-fg-muted">{t('threads.no-flags')}</span>
                )}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.last-message')}>
                {shortInstant(thread.lastMessageAt, locale, timeZone)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

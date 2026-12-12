'use client';

import { Banner, Button } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { shortInstant } from '../shared/format.ts';
import type { ConversationMessage } from './types.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';

/** The longest message the hub takes; the API checks it again. */
export const MESSAGE_MAX = 4000;

/**
 * A thread's messages, oldest first, as plain text (never HTML). `me` is the population reading
 * it, so its side sits on the end; the reader's own messages say "You", the others carry the
 * name `nameOf` gives.
 */
export function MessageList({
  messages,
  me,
  selfAccountId,
  names,
  fallback,
}: {
  readonly messages: readonly ConversationMessage[];
  readonly me: ConversationMessage['author'];
  readonly selfAccountId: string;
  /** Names by account id that the reader may see. */
  readonly names: Readonly<Record<string, string>>;
  /** The name of an author not in `names`, by side ("Mondapac team", "Agent"). */
  readonly fallback: Readonly<Record<ConversationMessage['author'], string>>;
}) {
  const t = useTranslations('agents');
  const locale = useLocale();
  const timeZone = useMarketTimeZone();
  if (messages.length === 0) {
    return <p className="text-fg-muted">{t('messages.empty')}</p>;
  }
  return (
    <ol className="flex flex-col gap-3" aria-label={t('messages.list')}>
      {messages.map((message) => {
        const mine = message.author === me;
        const who =
          message.authorAccountId === selfAccountId
            ? t('messages.you')
            : (names[message.authorAccountId] ?? fallback[message.author]);
        return (
          <li
            key={message.messageId}
            className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[42rem] whitespace-pre-wrap break-words rounded-lg border px-4 py-3 ${
                mine ? 'border-info-border bg-selected' : 'border-line bg-surface'
              }`}
            >
              {message.body}
            </div>
            <span className="text-xs text-fg-muted">
              {t('messages.meta', {
                who,
                when: shortInstant(message.createdAt, locale, timeZone),
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Write a message on a thread; `path` is the population's messages route of the thread. */
export function Composer({
  path,
  csrfToken,
}: {
  readonly path: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const id = useId();
  const [body, setBody] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const text = body.trim();
    if (inFlight.current) return;
    if (text === '') {
      setProblem(t('agents.messages.required'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi('POST', path, { body: text }, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'agents'));
      return;
    }
    setBody('');
    router.refresh();
  }

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2"
      noValidate
    >
      <label htmlFor={id} className="text-sm font-medium">
        {t('agents.messages.write')}
      </label>
      <textarea
        id={id}
        value={body}
        maxLength={MESSAGE_MAX}
        rows={3}
        aria-invalid={problem === null ? undefined : true}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        className="min-h-24 w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus"
        onChange={(event) => setBody(event.target.value)}
      />
      {problem === null ? null : (
        <div id={`${id}-problem`}>
          <Banner tone="critical">{problem}</Banner>
        </div>
      )}
      <div>
        <Button type="submit" loading={pending}>
          {t('agents.messages.send')}
        </Button>
      </div>
    </form>
  );
}

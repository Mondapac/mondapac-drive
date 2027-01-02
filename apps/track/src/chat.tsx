'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { chatClient, type ChatClient, type Failure } from './chat-client.ts';
import { REASON_MAX, type Chat, type Message, type Outgoing } from './chat-model.ts';
import { format, type Messages } from './i18n/messages.ts';

export const POLL_MS = 10_000;

export interface ChatPanelProps {
  readonly token: string;
  readonly messages: Messages;
  readonly locale: string;
  readonly timeZone: string;
  /** The delivery has ended: once the chat also closes, the page stops asking. */
  readonly ended: boolean;
  /** Injected by tests. */
  readonly client?: ChatClient;
}

const secondary = 'min-h-11 rounded-md border border-line-control px-3 text-sm disabled:opacity-60';
const primary =
  'min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:bg-accent-disabled';
const field = 'w-full rounded-md border border-line-input bg-surface px-3 py-2 text-base';

/** The recipient's chat with the courier; renders nothing until the API says it is enabled. */
export function ChatPanel({
  token,
  messages,
  locale,
  timeZone,
  ended,
  client: injected,
}: ChatPanelProps) {
  const t = messages.chat;
  const client = useMemo(() => injected ?? chatClient(token), [injected, token]);
  const [chat, setChat] = useState<Chat | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [reported, setReported] = useState<ReadonlySet<string>>(new Set());
  const [stopped, setStopped] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  /** Counts writes: a read that started before one is out of date and dropped. */
  const writes = useRef(0);
  const waitUntil = useRef(0);

  const finished = stopped || (ended && chat !== null && !chat.open);

  const refresh = useCallback(async () => {
    if (Date.now() < waitUntil.current) return;
    const before = writes.current;
    const result = await client.load();
    if (result.kind === 'ok') {
      if (before === writes.current) setChat(result.value);
    } else if (result.kind === 'unavailable') {
      setChat(null);
      setStopped(true);
    } else if (result.kind === 'throttled') {
      waitUntil.current = Date.now() + result.seconds * 1000;
    }
  }, [client]);

  useEffect(() => {
    if (finished) return;
    let loading = false;
    const poll = () => {
      if (loading || document.visibilityState !== 'visible') return;
      loading = true;
      void refresh().finally(() => {
        loading = false;
      });
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [refresh, finished]);

  const count = chat?.messages.length ?? 0;
  useEffect(() => {
    if (log.current !== null) log.current.scrollTop = log.current.scrollHeight;
  }, [count]);

  const time = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }),
    [locale, timeZone],
  );

  if (chat === null || !chat.enabled) return null;

  const explain = (failure: Failure) => {
    if (failure.kind === 'throttled') return format(t.wait, { seconds: failure.seconds });
    if (failure.kind === 'closed') return t.closed;
    return t.failed;
  };

  const send = async (message: Outgoing) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    writes.current += 1;
    const result = await client.send(message);
    writes.current += 1;
    setBusy(false);
    if (result.kind === 'ok') {
      if ('body' in message) setDraft('');
      setChat((current) =>
        current === null || current.messages.some((m) => m.id === result.value.id)
          ? current
          : { ...current, messages: [...current.messages, result.value] },
      );
    } else if (result.kind === 'closed') {
      setChat((current) => (current === null ? current : { ...current, open: false }));
    } else {
      setNotice(explain(result));
    }
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (draft.trim() !== '') void send({ body: draft.trim() });
  };

  const report = async (messageId: string, reason: string) => {
    setBusy(true);
    setNotice(null);
    const result = await client.report(messageId, reason);
    setBusy(false);
    if (result.kind === 'ok') {
      setReported((current) => new Set(current).add(messageId));
      setReporting(null);
    } else {
      setNotice(result.kind === 'throttled' ? explain(result) : t.reportFailed);
    }
  };

  const item = (message: Message) => (
    <li
      key={message.id}
      className={`flex max-w-[85%] flex-col gap-1 ${message.mine ? 'items-end self-end' : 'items-start self-start'}`}
    >
      <p
        dir="auto"
        className={`rounded-lg px-3 py-2 break-words whitespace-pre-wrap [overflow-wrap:anywhere] ${
          message.mine ? 'bg-accent text-on-accent' : 'bg-subtle'
        }`}
      >
        <span className="sr-only">{message.mine ? t.you : t.author[message.author]}: </span>
        {message.body}
      </p>
      <p className="flex items-center gap-2 text-xs text-fg-muted">
        <span aria-hidden="true">{message.mine ? t.you : t.author[message.author]}</span>
        <time dateTime={message.createdAt}>{time.format(Date.parse(message.createdAt))}</time>
        {message.author === 'courier' && !message.mine ? (
          reported.has(message.id) ? (
            <span role="status">{t.reported}</span>
          ) : (
            <button
              type="button"
              className="min-h-6 px-1 text-link underline"
              aria-label={format(t.reportMessage, {
                time: time.format(Date.parse(message.createdAt)),
              })}
              aria-expanded={reporting === message.id}
              onClick={() => setReporting(reporting === message.id ? null : message.id)}
            >
              {t.report}
            </button>
          )
        ) : null}
      </p>
      {reporting === message.id ? (
        <ReportForm
          messages={t}
          busy={busy}
          onSend={(reason) => void report(message.id, reason)}
          onCancel={() => setReporting(null)}
        />
      ) : null}
    </li>
  );

  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
      aria-labelledby="chat-title"
    >
      <h2 id="chat-title" className="font-semibold">
        {t.title}
      </h2>
      {chat.messages.length === 0 && chat.open ? (
        <p className="text-sm text-fg-secondary">{t.empty}</p>
      ) : null}
      {/* Always mounted, so the first new message is announced too. */}
      <ol
        ref={log}
        role="log"
        aria-label={t.log}
        aria-relevant="additions"
        tabIndex={0}
        className="flex max-h-80 flex-col gap-3 overflow-y-auto"
      >
        {chat.messages.map(item)}
      </ol>

      {chat.open ? (
        <>
          {chat.quickReplies.length > 0 ? (
            <div role="group" aria-label={t.quickReplies} className="flex flex-wrap gap-2">
              {chat.quickReplies.map((reply) => (
                <button
                  key={reply.index}
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => void send({ quickReply: reply.index })}
                >
                  {reply.text}
                </button>
              ))}
            </div>
          ) : null}
          <form className="flex items-end gap-2" onSubmit={submit}>
            <label className="min-w-0 flex-1">
              <span className="sr-only">{t.input}</span>
              <textarea
                className={field}
                rows={2}
                dir="auto"
                maxLength={chat.maxLength}
                placeholder={t.input}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) {
                    return;
                  }
                  submit(event);
                }}
              />
            </label>
            <button type="submit" className={primary} disabled={busy || draft.trim() === ''}>
              {t.send}
            </button>
          </form>
        </>
      ) : (
        <p className="text-sm text-fg-secondary">{t.closed}</p>
      )}
      <p role="alert" className="text-sm text-critical-fg empty:hidden">
        {notice}
      </p>
    </section>
  );
}

function ReportForm({
  messages: t,
  busy,
  onSend,
  onCancel,
}: {
  messages: Messages['chat'];
  busy: boolean;
  onSend: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="flex w-full min-w-60 flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim() !== '') onSend(reason.trim());
      }}
    >
      <label className="flex flex-col gap-1 text-sm">
        {t.reason}
        <input
          autoFocus
          className={field}
          maxLength={REASON_MAX}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={secondary} disabled={busy || reason.trim() === ''}>
          {t.sendReport}
        </button>
        <button
          type="button"
          className="min-h-11 px-2 text-sm text-link underline"
          onClick={onCancel}
        >
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

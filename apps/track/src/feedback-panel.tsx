'use client';

import { useMemo, useState, type ReactNode } from 'react';
import type { FeedbackView } from './feedback-model.ts';
import { format, type Messages } from './i18n/messages.ts';

/** One write of the page, answered with the fresh view or an error code. */
export type SendFeedback = (
  write: Readonly<Record<string, unknown>> & { readonly action: string },
) => Promise<{
  readonly view?: FeedbackView;
  readonly checkoutUrl?: string;
  readonly code?: string;
}>;

export interface FeedbackPanelProps {
  readonly token: string;
  readonly initial: FeedbackView;
  /** The tracking link's phase: `delivered`, `not_delivered`, a running one, ... */
  readonly phase: string;
  readonly messages: Messages;
  readonly locale: string;
  readonly timeZone: string;
  /** Injected by tests; a same-origin fetch to this page's relay otherwise. */
  readonly send?: SendFeedback;
  /** Injected by tests; the browser's navigation otherwise. */
  readonly openCheckout?: (url: string) => void;
}

const relay =
  (token: string): SendFeedback =>
  async (write) => {
    try {
      const response = await fetch(`/t/${token}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(write),
        credentials: 'omit',
        cache: 'no-store',
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) return { code: typeof body['code'] === 'string' ? body['code'] : 'error' };
      return body;
    } catch {
      return { code: 'error' };
    }
  };

const RUNNING = new Set(['awaiting_courier', 'heading_to_pickup', 'on_the_way', 'arriving']);

function Card({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const button =
  'min-h-11 rounded-md bg-accent px-4 font-semibold text-on-accent disabled:opacity-50';
const field = 'min-h-11 rounded-md border border-line-control bg-page px-3 py-2';

/**
 * What the recipient can do on the tracking page (package 95): instructions and drop-off choice
 * while it runs, a new window, the proof photo, a rating with tags, a problem report and a tip.
 * Each part shows only when the Market's setting and the delivery's state allow it; the API
 * checks every rule again.
 */
export function FeedbackPanel({
  token,
  initial,
  phase,
  messages,
  locale,
  timeZone,
  send = relay(token),
  openCheckout = (url) => window.location.assign(url),
}: FeedbackPanelProps) {
  const t = messages.feedback;
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly part: string; readonly text: string } | null>(
    null,
  );
  const [instructions, setInstructions] = useState(initial.preferences.instructions ?? '');
  const [safePlace, setSafePlace] = useState(initial.preferences.safePlace ?? '');
  const [drop, setDrop] = useState(initial.preferences.dropPreference);
  const [windowStart, setWindowStart] = useState(initial.windows[0]?.start ?? '');
  const [score, setScore] = useState(0);
  const [tags, setTags] = useState<readonly string[]>([]);
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState(initial.problemTypes[0] ?? '');
  const [problemComment, setProblemComment] = useState('');
  const [tipAmount, setTipAmount] = useState(initial.tip?.presets[0] ?? 0);

  const day = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone,
      }),
    [locale, timeZone],
  );
  const time = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }),
    [locale, timeZone],
  );
  const windowText = (start: string, end: string) =>
    format(t.requestWindow, {
      day: day.format(Date.parse(start)),
      from: time.format(Date.parse(start)),
      to: time.format(Date.parse(end)),
    });
  const money = (minor: number, currency: string) => {
    const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(minor / 10 ** digits);
  };
  const errorText = (code: string) => t.errors[code] ?? t.errorOther;

  async function write(
    part: string,
    data: Readonly<Record<string, unknown>> & { readonly action: string },
    done: string,
  ): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    const answer = await send(data);
    setBusy(false);
    if (answer.code !== undefined) {
      setNotice({ part, text: errorText(answer.code) });
      return false;
    }
    if (answer.view !== undefined) setView(answer.view);
    if (answer.checkoutUrl !== undefined && answer.checkoutUrl.startsWith('https://')) {
      openCheckout(answer.checkoutUrl);
    }
    setNotice({ part, text: done });
    return true;
  }
  const noticeOf = (part: string) =>
    notice?.part === part ? (
      <p role="status" className="text-sm text-fg-secondary">
        {notice.text}
      </p>
    ) : null;

  const running = RUNNING.has(phase);
  const { actions, preferences } = view;
  const showWishes =
    running &&
    phase !== 'arriving' &&
    (actions.instructions || actions.dropPreference) &&
    preferences.changesLeft > 0;
  const requestKind = actions.reschedule ? 'reschedule' : actions.redelivery ? 'redelivery' : null;
  const lastRequest = view.requests[view.requests.length - 1];

  return (
    <div className="flex flex-col gap-4">
      {view.languages.length > 1 ? (
        <nav aria-label={t.language} className="flex flex-wrap gap-2 text-sm">
          {view.languages.map((lang) => (
            <a
              key={lang}
              href={`?lang=${lang}`}
              lang={lang}
              aria-current={lang === view.language ? 'true' : undefined}
              className={`rounded-full border border-line px-3 py-1 ${
                lang === view.language ? 'bg-accent text-on-accent' : 'text-link'
              }`}
            >
              {t.languageName[lang] ?? lang}
            </a>
          ))}
        </nav>
      ) : null}

      {showWishes ? (
        <Card title={t.wishesTitle}>
          {actions.dropPreference ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm text-fg-secondary">{t.dropTitle}</legend>
              {(['leave_at_door', 'hand_to_me'] as const).map((choice) => (
                <label key={choice} className="flex min-h-11 items-center gap-3">
                  <input
                    type="radio"
                    name="drop"
                    checked={drop === choice}
                    onChange={() => setDrop(choice)}
                  />
                  {t.drop[choice]}
                </label>
              ))}
            </fieldset>
          ) : null}
          {actions.instructions ? (
            <>
              <label className="flex flex-col gap-1 text-sm">
                {t.safePlace}
                <input
                  className={field}
                  value={safePlace}
                  maxLength={preferences.maxLength}
                  onChange={(event) => setSafePlace(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t.instructions}
                <textarea
                  className={field}
                  rows={3}
                  value={instructions}
                  maxLength={preferences.maxLength}
                  onChange={(event) => setInstructions(event.target.value)}
                />
                <span className="text-xs text-fg-muted">
                  {format(t.charactersLeft, {
                    count: preferences.maxLength - [...instructions].length,
                  })}
                </span>
              </label>
            </>
          ) : null}
          <p className="text-xs text-fg-muted">
            {format(t.changesLeft, { count: preferences.changesLeft })}
          </p>
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() =>
              void write(
                'wishes',
                {
                  action: 'preferences',
                  ...(actions.dropPreference && drop !== null ? { dropPreference: drop } : {}),
                  ...(actions.instructions
                    ? {
                        instructions: instructions.trim() || null,
                        safePlace: safePlace.trim() || null,
                      }
                    : {}),
                },
                t.saved,
              )
            }
          >
            {t.save}
          </button>
          {noticeOf('wishes')}
        </Card>
      ) : null}

      {requestKind !== null && (view.windows.length > 0 || lastRequest !== undefined) ? (
        <Card
          title={requestKind === 'reschedule' ? t.requestTitleReschedule : t.requestTitleRedelivery}
        >
          {lastRequest !== undefined ? (
            <p className="text-sm">
              {windowText(lastRequest.windowStart, lastRequest.windowEnd)} ·{' '}
              {t.requestStatus[lastRequest.status]}
            </p>
          ) : null}
          {view.requestsLeft > 0 && view.windows.length > 0 ? (
            <>
              <label className="flex flex-col gap-1 text-sm">
                {t.requestPick}
                <select
                  className={field}
                  value={windowStart}
                  onChange={(event) => setWindowStart(event.target.value)}
                >
                  {view.windows.map((window) => (
                    <option key={window.start} value={window.start}>
                      {windowText(window.start, window.end)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={button}
                disabled={busy || windowStart === ''}
                onClick={() => {
                  const chosen = view.windows.find((window) => window.start === windowStart);
                  void write(
                    'request',
                    { action: 'request', kind: requestKind, windowStart },
                    format(t.requestSent, {
                      window: chosen === undefined ? '' : windowText(chosen.start, chosen.end),
                    }),
                  );
                }}
              >
                {t.requestSend}
              </button>
            </>
          ) : null}
          {noticeOf('request')}
        </Card>
      ) : null}

      {actions.proofPhoto ? (
        <Card title={t.photoTitle}>
          <img
            src={`/t/${token}/proof-photo`}
            alt={t.photoAlt}
            className="max-h-96 w-full rounded-md object-contain"
            referrerPolicy="no-referrer"
          />
        </Card>
      ) : null}

      {view.rating !== null ? (
        <Card title={t.rateTitle}>
          <p aria-label={format(t.rateStars, { count: view.rating.score })}>
            <span aria-hidden="true" className="text-2xl text-accent">
              {'★'.repeat(view.rating.score)}
              <span className="text-fg-muted">{'★'.repeat(5 - view.rating.score)}</span>
            </span>
          </p>
          <p className="text-sm text-fg-secondary">{t.rated}</p>
        </Card>
      ) : actions.rate ? (
        <Card title={t.rateTitle}>
          <div role="radiogroup" aria-label={t.rateTitle} className="flex gap-1" dir="ltr">
            {[1, 2, 3, 4, 5].map((stars) => (
              <button
                key={stars}
                type="button"
                role="radio"
                aria-checked={score === stars}
                aria-label={format(t.rateStars, { count: stars })}
                className={`size-11 text-3xl ${stars <= score ? 'text-accent' : 'text-fg-muted'}`}
                onClick={() => setScore(stars)}
              >
                ★
              </button>
            ))}
          </div>
          {score > 0 && view.ratingTags.length > 0 ? (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="mb-1 text-sm text-fg-secondary">{t.rateTags}</legend>
              {view.ratingTags.map((tag) => {
                const on = tags.includes(tag.code);
                return (
                  <button
                    key={tag.code}
                    type="button"
                    aria-pressed={on}
                    className={`min-h-9 rounded-full border px-3 text-sm ${
                      on ? 'border-accent bg-accent text-on-accent' : 'border-line'
                    }`}
                    onClick={() =>
                      setTags(on ? tags.filter((code) => code !== tag.code) : [...tags, tag.code])
                    }
                  >
                    {t.tags[tag.code] ?? tag.label}
                  </button>
                );
              })}
            </fieldset>
          ) : null}
          {score > 0 && view.commentMaxLength > 0 ? (
            <label className="flex flex-col gap-1 text-sm">
              {t.comment}
              <textarea
                className={field}
                rows={2}
                value={comment}
                maxLength={view.commentMaxLength}
                onChange={(event) => setComment(event.target.value)}
              />
            </label>
          ) : null}
          <button
            type="button"
            className={button}
            disabled={busy || score === 0}
            onClick={() =>
              void write(
                'rating',
                { action: 'rating', score, tags, comment: comment.trim() || null },
                t.rated,
              )
            }
          >
            {t.rateSend}
          </button>
          {noticeOf('rating')}
        </Card>
      ) : null}

      {view.tip !== null && (actions.tip || view.tip.given !== null) ? (
        <Card title={t.tipTitle}>
          {view.tip.given !== null ? (
            <p>{format(t.tipGiven, { amount: money(view.tip.given.amount, view.tip.currency) })}</p>
          ) : (
            <>
              <p className="text-sm text-fg-secondary">{t.tipNote}</p>
              <div className="flex flex-wrap gap-2">
                {view.tip.presets.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    aria-pressed={tipAmount === amount}
                    className={`min-h-11 rounded-md border px-4 ${
                      tipAmount === amount
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line'
                    }`}
                    onClick={() => setTipAmount(amount)}
                  >
                    {money(amount, view.tip!.currency)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={button}
                disabled={busy || tipAmount < 1 || tipAmount > view.tip.max}
                onClick={() => void write('tip', { action: 'tip', amount: tipAmount }, t.tipNote)}
              >
                {format(t.tipSend, { amount: money(tipAmount, view.tip.currency) })}
              </button>
            </>
          )}
          {noticeOf('tip')}
        </Card>
      ) : null}

      {actions.reportProblem && view.problemsLeft > 0 && view.problemTypes.length > 0 ? (
        <details className="rounded-lg border border-line bg-surface p-4">
          <summary className="min-h-11 cursor-pointer font-semibold leading-[2.75rem]">
            {t.problemTitle}
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {t.problemType}
              <select
                className={field}
                value={problem}
                onChange={(event) => setProblem(event.target.value)}
              >
                {view.problemTypes.map((type) => (
                  <option key={type} value={type}>
                    {t.problemTypes[type] ?? type}
                  </option>
                ))}
              </select>
            </label>
            {view.problemCommentMaxLength > 0 ? (
              <label className="flex flex-col gap-1 text-sm">
                {t.comment}
                <textarea
                  className={field}
                  rows={2}
                  value={problemComment}
                  maxLength={view.problemCommentMaxLength}
                  onChange={(event) => setProblemComment(event.target.value)}
                />
              </label>
            ) : null}
            <button
              type="button"
              className={button}
              disabled={busy || problem === ''}
              onClick={() =>
                void write(
                  'problem',
                  { action: 'problem', type: problem, comment: problemComment.trim() || null },
                  t.problemSent,
                ).then((ok) => {
                  if (ok) setProblemComment('');
                })
              }
            >
              {t.problemSend}
            </button>
          </div>
          {noticeOf('problem')}
        </details>
      ) : (
        noticeOf('problem')
      )}
    </div>
  );
}

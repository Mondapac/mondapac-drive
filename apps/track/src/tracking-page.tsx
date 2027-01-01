'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { format, type Messages } from './i18n/messages.ts';
import { etaWindow, isFinal, isStale, readView, timeline, type TrackingView } from './model.ts';
import { CourierMap } from './courier-map.tsx';
import { ChatPanel } from './chat.tsx';

export interface TrackingPageProps {
  readonly token: string;
  readonly initial: TrackingView;
  readonly messages: Messages;
  readonly locale: string;
  readonly timeZone: string;
  /** Null: no map provider is configured; the page describes the courier in words instead. */
  readonly map: { readonly styleUrl: string; readonly zoom: number } | null;
  /** Injected by tests; the browser's EventSource otherwise. */
  readonly openStream?: (url: string) => EventSource;
  readonly now?: () => number;
  /** What the recipient can do (package 95), shown above the footer. */
  readonly children?: ReactNode;
}

/** How long the page waits before opening the live channel again after it dropped. */
const RETRY_MS = [5_000, 15_000, 60_000];

/**
 * The recipient's tracking page: the order, the status timeline, the arrival window, the
 * courier's first name and vehicle, a live dot while the order is on its way, the PIN hint and
 * the support number. Updates arrive over the same-origin live channel until the delivery ends.
 */
export function TrackingPage({
  token,
  initial,
  messages: t,
  locale,
  timeZone,
  map,
  openStream = (url) => new EventSource(url),
  now = Date.now,
  children,
}: TrackingPageProps) {
  const [view, setView] = useState(initial);
  const [gone, setGone] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [clock, setClock] = useState(now);

  useEffect(() => {
    if (isFinal(initial.phase)) return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let closed = false;
    const open = () => {
      source = openStream(`/t/${token}/live`);
      source.addEventListener('view', (event) => {
        const next = readView(JSON.parse((event as MessageEvent<string>).data));
        if (next === undefined) return;
        attempts = 0;
        setReconnecting(false);
        setView(next);
        setClock(now());
        if (isFinal(next.phase)) close();
      });
      source.addEventListener('end', () => {
        setGone(true);
        close();
      });
      source.onerror = () => {
        // The API closes a channel after a while; reconnect ourselves, more slowly each time.
        source?.close();
        if (closed) return;
        setReconnecting(true);
        retry = setTimeout(open, RETRY_MS[Math.min(attempts, RETRY_MS.length - 1)]);
        attempts += 1;
      };
    };
    const close = () => {
      closed = true;
      source?.close();
      clearTimeout(retry);
    };
    open();
    const tick = setInterval(() => setClock(now()), 30_000);
    return () => {
      close();
      clearInterval(tick);
    };
  }, [token, initial.phase, openStream, now]);

  const time = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }),
    [locale, timeZone],
  );
  const steps = timeline(view.phase);
  const final = isFinal(view.phase);
  const vehicle =
    view.vehicle === undefined ? undefined : (t.vehicle[view.vehicle] ?? t.vehicleOther);
  const arrival = view.etaSeconds === undefined ? undefined : etaWindow(clock, view.etaSeconds);
  const stale = view.courier !== undefined && isStale(clock, view.courier.recordedAt);
  const carried = view.phase === 'on_the_way' || view.phase === 'arriving';

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 px-4 py-6">
      <header className="flex flex-col gap-1">
        <p className="text-sm text-fg-secondary">
          {view.reference === undefined
            ? t.orderUnknown
            : format(t.order, { reference: view.reference })}
        </p>
        <h1 className="text-2xl font-semibold" aria-live="polite">
          {t.phase[view.phase]}
        </h1>
        {!final && reconnecting ? <p className="text-sm text-fg-muted">{t.reconnecting}</p> : null}
      </header>

      {gone ? (
        <section className="rounded-lg border border-line bg-surface p-4">
          <h2 className="font-semibold">{t.unavailableTitle}</h2>
          <p className="text-sm text-fg-secondary">{t.unavailableBody}</p>
        </section>
      ) : null}

      {final && view.phase !== 'delivered' ? (
        <section className="rounded-lg border border-attention-fg bg-attention-bg p-4 text-attention-fg">
          <p>{t.outcome[view.phase]}</p>
        </section>
      ) : null}
      {view.phase === 'delivered' ? (
        <section className="rounded-lg bg-success-bg p-4 text-success-fg">
          <p>{t.outcome.delivered}</p>
        </section>
      ) : null}

      {!final ? (
        <section className="rounded-lg border border-line bg-surface p-4" aria-label={t.title}>
          {arrival !== undefined ? (
            <p className="text-lg font-semibold">
              {format(t.eta, { from: time.format(arrival.from), to: time.format(arrival.to) })}
            </p>
          ) : (
            <p className="text-sm text-fg-secondary">{t.etaUnknown}</p>
          )}
          {vehicle !== undefined ? (
            <p className="mt-2">
              {view.courierFirstName === undefined
                ? format(t.courierNoName, { vehicle })
                : format(t.courier, { name: view.courierFirstName, vehicle })}
            </p>
          ) : null}
        </section>
      ) : null}

      {carried && view.courier !== undefined && map !== null ? (
        <section className="flex flex-col gap-1">
          <CourierMap
            styleUrl={map.styleUrl}
            zoom={map.zoom}
            label={t.map}
            courier={view.courier}
          />
          <p className="text-xs text-fg-muted">
            {stale
              ? format(t.lastSeen, { time: time.format(Date.parse(view.courier.recordedAt)) })
              : t.live}
          </p>
        </section>
      ) : null}
      {carried && view.courier !== undefined && map === null ? (
        <section className="rounded-lg border border-line bg-surface p-4 text-sm">
          <p>{t.listFallback}</p>
          <p className="text-fg-muted">
            {format(t.lastSeen, { time: time.format(Date.parse(view.courier.recordedAt)) })}
          </p>
        </section>
      ) : null}
      {carried && view.courier === undefined && view.etaSeconds !== undefined ? (
        <p className="text-sm text-fg-secondary">{t.positionHidden}</p>
      ) : null}

      {!final && view.pinDigits !== undefined ? (
        <p className="rounded-lg bg-info-bg p-4 text-sm text-info-fg">
          {format(t.pinHint, { digits: view.pinDigits })}
        </p>
      ) : null}

      {!gone ? (
        <ChatPanel token={token} messages={t} locale={locale} timeZone={timeZone} ended={final} />
      ) : null}

      {steps !== undefined ? (
        <ol className="flex flex-col gap-2" aria-label={t.title}>
          {steps.map(({ step, state }) => (
            <li
              key={step}
              aria-current={state === 'current' ? 'step' : undefined}
              className={`flex items-center gap-3 ${state === 'upcoming' ? 'text-fg-muted' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`inline-block size-3 shrink-0 rounded-full ${
                  state === 'upcoming' ? 'border border-line-control' : 'bg-accent'
                }`}
              />
              <span className={state === 'current' ? 'font-semibold' : ''}>{t.step[step]}</span>
              <span className="sr-only">{t.stepState[state]}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {children}

      <footer className="mt-auto flex flex-col gap-1 border-t border-line pt-4 text-sm">
        <p>{t.help}</p>
        <a className="font-semibold text-link underline" href={`tel:${view.supportPhone}`}>
          {t.call} <bdi dir="ltr">{view.supportPhone}</bdi>
        </a>
        <p className="text-xs text-fg-muted">{t.privacy}</p>
      </footer>
    </main>
  );
}

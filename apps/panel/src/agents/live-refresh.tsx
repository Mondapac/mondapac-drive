'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** How long the page waits after an event before it reads itself again (events come in bursts). */
export const REFRESH_DEBOUNCE_MILLISECONDS = 600;
/** When the stream cannot be held, the page reads itself this often instead. */
export const POLL_MILLISECONDS = 20_000;

/**
 * Keeps a hub page current: it listens to the population's event stream (ids only, through the
 * relay) and reads the page again after each burst. When the stream fails it closes and falls
 * back to polling, so a proxy that drops server-sent events never leaves the page stale for
 * long. Nothing an event carries is shown; the page reads everything again from the API.
 */
export function LiveRefresh({
  stream,
  eventSourceImpl,
}: {
  /** The relay path of the stream, e.g. `agents/admin/stream`. */
  readonly stream: string;
  /** Injected in tests; the browser's EventSource otherwise. */
  readonly eventSourceImpl?: typeof EventSource;
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const refresh = () => {
      if (timer.current !== null) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        router.refresh();
      }, REFRESH_DEBOUNCE_MILLISECONDS);
    };
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      poll ??= setInterval(() => router.refresh(), POLL_MILLISECONDS);
    };
    const Source = eventSourceImpl ?? (typeof EventSource === 'undefined' ? null : EventSource);
    let source: EventSource | null = null;
    if (Source === null) startPolling();
    else {
      source = new Source(`/api/${stream}`, { withCredentials: true });
      source.onmessage = refresh;
      source.onerror = () => {
        source?.close();
        startPolling();
      };
    }
    return () => {
      source?.close();
      if (poll !== null) clearInterval(poll);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [stream, eventSourceImpl, router]);

  return null;
}

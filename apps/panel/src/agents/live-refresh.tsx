'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often a hub page reads itself again while it is open. */
export const POLL_MILLISECONDS = 20_000;

/**
 * Keeps a hub page current by reading it again every {@link POLL_MILLISECONDS} while the tab
 * is visible. The agent hub has no push stream yet (contract: poll the thread and message
 * lists), so this is the whole mechanism; the page reads everything again from the API.
 */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    const poll = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        router.refresh();
      }
    }, POLL_MILLISECONDS);
    return () => clearInterval(poll);
  }, [router]);
  return null;
}

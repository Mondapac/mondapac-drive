'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often a page with live alerts reads itself again. */
export const SAFETY_POLL_MILLISECONDS = 10_000;

/**
 * Reads the page again every 10 s while the tab is visible, and at once when it becomes visible
 * again. Used where an alert is active or can appear.
 */
export function SafetyPoll() {
  const router = useRouter();
  useEffect(() => {
    const read = () => {
      if (document.visibilityState !== 'hidden') router.refresh();
    };
    const poll = setInterval(read, SAFETY_POLL_MILLISECONDS);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', read);
    };
  }, [router]);
  return null;
}

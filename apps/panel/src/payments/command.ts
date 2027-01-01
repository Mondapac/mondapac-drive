'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

/**
 * One write to the payments API from a button or a dialog: one at a time, the refusal as a
 * sentence in `problem`, the page re-read after success. `run` answers the body, or null.
 */
export function useCommand(csrfToken: string) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run<T>(
    method: 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ readonly body: T } | null> {
    if (inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>(method, `billing/admin/payments/${path}`, body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'payments'));
      return null;
    }
    router.refresh();
    return { body: result.body };
  }

  return { t, router, notify, pending, problem, setProblem, run };
}

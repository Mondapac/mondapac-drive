'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

/**
 * One command on a place, always behind a confirmation: hide a note (POST), remove the access
 * code or forget the pin (DELETE). The API checks `places.place.manage` again and audits it.
 */
export function PlaceAction({
  method,
  path,
  label,
  name,
  title,
  body,
  done,
  csrfToken,
}: {
  readonly method: 'POST' | 'DELETE';
  readonly path: string;
  readonly label: string;
  /** The accessible name when several rows share the label; starts with the visible label. */
  readonly name?: string;
  readonly title: string;
  readonly body: string;
  readonly done: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(method, path, method === 'POST' ? {} : undefined, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'places'));
      return;
    }
    setOpen(false);
    notify({ tone: 'success', text: done });
    router.refresh();
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-label={name}
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('places.keep')}
            </Button>
            <Button variant="destructive" loading={pending} onClick={() => void run()}>
              {label}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{body}</p>
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}

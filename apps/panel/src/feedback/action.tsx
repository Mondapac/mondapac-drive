'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

const NOTE_MAX = 1000;

/**
 * One command on a piece of feedback, always behind a confirmation: close a review or a problem
 * (with an optional note), or record what became of a request. The API checks
 * `feedback.feedback.manage` again and audits it.
 */
export function FeedbackAction({
  path,
  body,
  label,
  name,
  title,
  explain,
  done,
  csrfToken,
}: {
  readonly path: string;
  /** The fixed body; without it the dialog asks for a note and sends `{ note }`. */
  readonly body?: Readonly<Record<string, string>>;
  readonly label: string;
  /** The accessible name when several rows share the label; starts with the visible label. */
  readonly name: string;
  readonly title: string;
  readonly explain: string;
  readonly done: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      path,
      body ?? { note: note.trim() === '' ? null : note.trim() },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'feedback'));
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
              {t('feedback.cancel')}
            </Button>
            <Button variant="primary" loading={pending} onClick={() => void run()}>
              {label}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{explain}</p>
          {body === undefined ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={noteId} className="text-sm font-medium text-fg">
                {t('feedback.note')}
              </label>
              <textarea
                id={noteId}
                rows={3}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
              />
            </div>
          ) : null}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}

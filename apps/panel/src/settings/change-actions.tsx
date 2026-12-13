'use client';

import { Banner, Button, Dialog, TextField, type ButtonVariant } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

export type Decision = 'approve' | 'reject' | 'withdraw';

/**
 * One decision on a settings change (approve, reject, withdraw): a button, then a dialog that
 * says what happens and takes an optional note, sent as `{ note }`. The API checks the key, the
 * second-admin rule and the change's state again, whatever the button showed.
 */
export function ChangeAction({
  decision,
  path,
  csrfToken,
  variant = 'secondary',
}: {
  readonly decision: Decision;
  /** The relay path of the command, e.g. `settings/admin/pricing/changes/<id>/approve`. */
  readonly path: string;
  readonly csrfToken: string;
  readonly variant?: ButtonVariant;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const trimmed = note.trim();
    const result = await callApi(
      'POST',
      path,
      { note: trimmed === '' ? null : trimmed },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'settings'));
      return;
    }
    setOpen(false);
    setNote('');
    notify({ tone: 'success', text: t(`settings.decision.${decision}.done`) });
    router.refresh();
  }

  return (
    <>
      <Button
        variant={variant}
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t(`settings.decision.${decision}.label`)}
      </Button>
      <Dialog
        open={open}
        title={t(`settings.decision.${decision}.title`)}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('settings.decision.keep')}
            </Button>
            <Button
              variant={decision === 'approve' ? 'primary' : 'destructive'}
              type="submit"
              form={formId}
              loading={pending}
            >
              {t(`settings.decision.${decision}.label`)}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={formId}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          noValidate
        >
          <p>{t(`settings.decision.${decision}.body`)}</p>
          <TextField
            label={t('settings.note.label')}
            optionalLabel={t('settings.optional')}
            maxLength={200}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}

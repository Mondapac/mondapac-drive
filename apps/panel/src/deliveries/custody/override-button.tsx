'use client';

import { Banner, Button, Dialog, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../api/client.ts';
import { messageFor } from '../../ops/errors.ts';
import { useNotice } from '../../ops/notice.tsx';
import { REASON_MAX, type ScanStage } from './types.ts';

/** A dispatcher lifts one stage's scan guard with a reason; the API audits it. */
export function OverrideButton({
  deliveryId,
  stage,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly stage: ScanStage;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const text = reason.trim();
    setMissing(text === '');
    setProblem(null);
    if (text === '') return;
    inFlight.current = true;
    setPending(true);
    const result = await callApi<unknown>(
      'POST',
      `delivery/admin/deliveries/${deliveryId}/custody/override`,
      { stage, reason: text },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'custody'));
      // Someone else lifted it, or the courier scanned meanwhile: read the page again.
      if (result.failure.code === 'parcel.override-not-needed') router.refresh();
      return;
    }
    setOpen(false);
    setReason('');
    notify({ tone: 'success', text: t(`custody.override.done.${stage}`) });
    router.refresh();
  }

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setMissing(false);
          setProblem(null);
          setOpen(true);
        }}
      >
        {t(`custody.override.button.${stage}`)}
      </Button>
      <Dialog
        open={open}
        title={t(`custody.override.button.${stage}`)}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('ops.cancel')}
            </Button>
            <Button type="submit" form={formId} loading={pending}>
              {t('custody.override.action')}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={formId}
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <p>{t(`custody.override.body.${stage}`)}</p>
          <TextField
            label={t('custody.override.reason')}
            help={t('custody.override.help')}
            error={missing ? t('custody.error.parcel.reason-required') : undefined}
            value={reason}
            maxLength={REASON_MAX}
            required
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
          />
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}

'use client';

import { Button, LinkButton, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { safeLink } from './safe-link.ts';
import { problemText } from './problem.ts';
import { FormDialog } from './form-dialog.tsx';
import { PHONE } from './form-check.ts';

export function CancelDeliveryButton({
  id,
  csrfToken,
}: {
  readonly id: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.delivery.cancel');
  return (
    <FormDialog
      button={t('button')}
      title={t('title')}
      action={t('action')}
      path={`merchant-portal/deliveries/${id}/cancel`}
      csrfToken={csrfToken}
      done={t('done')}
      initial={{ reason: '' }}
      check={(values) =>
        values.reason.trim() === ''
          ? { error: t('reason-required') }
          : { body: { reason: values.reason.trim() } }
      }
      fields={(values, set) => (
        <TextField
          label={t('reason')}
          help={t('help')}
          maxLength={500}
          value={values.reason}
          onChange={(event) => set({ reason: event.target.value })}
        />
      )}
    />
  );
}

/** Change the drop-off contact and notes before pickup; the address is a new booking. */
export function InstructionsButton({
  id,
  contactName,
  contactPhone,
  notes,
  csrfToken,
}: {
  readonly id: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly notes: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.delivery.instructions');
  return (
    <FormDialog
      button={t('button')}
      title={t('title')}
      action={t('action')}
      method="PATCH"
      path={`merchant-portal/deliveries/${id}/instructions`}
      csrfToken={csrfToken}
      done={t('done')}
      initial={{ contactName, contactPhone, notes }}
      check={(values) => {
        if (values.contactName.trim() === '') return { error: t('name-required') };
        if (!PHONE.test(values.contactPhone.trim())) return { error: t('phone-invalid') };
        return {
          body: {
            contactName: values.contactName.trim(),
            contactPhone: values.contactPhone.trim(),
            notes: values.notes.trim(),
          },
        };
      }}
      fields={(values, set) => (
        <>
          <TextField
            label={t('name')}
            maxLength={120}
            value={values.contactName}
            onChange={(event) => set({ contactName: event.target.value })}
          />
          <TextField
            label={t('phone')}
            type="tel"
            dir="ltr"
            value={values.contactPhone}
            onChange={(event) => set({ contactPhone: event.target.value })}
          />
          <TextField
            label={t('notes')}
            maxLength={500}
            value={values.notes}
            onChange={(event) => set({ notes: event.target.value })}
          />
        </>
      )}
    />
  );
}

/**
 * Asks for a tracking link only when the person wants one (a link shows the courier's live
 * location, so none is made on a page read). The link lives in this component's memory only.
 */
export function TrackingLinkButton({
  id,
  csrfToken,
}: {
  readonly id: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function ask() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<{ url: string; expiresAt: string }>(
      'POST',
      `merchant-portal/deliveries/${id}/tracking-link`,
      {},
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(
        result.failure.code === 'tracking.ended'
          ? t('merchantPortal.delivery.tracking.ended')
          : problemText(t, result.failure),
      );
      return;
    }
    const url = result.body === undefined ? null : safeLink(result.body.url);
    if (url !== null && result.body !== undefined)
      setLink({ url, expiresAt: result.body.expiresAt });
  }

  if (link !== null) {
    return (
      <LinkButton variant="secondary" href={link.url} target="_blank" rel="noreferrer">
        {t('merchantPortal.delivery.tracking.open')}
      </LinkButton>
    );
  }
  return (
    <span className="flex flex-col gap-1">
      <Button variant="secondary" loading={pending} onClick={() => void ask()}>
        {t('merchantPortal.delivery.tracking.button')}
      </Button>
      {problem === null ? null : <span className="text-sm text-fg-critical">{problem}</span>}
    </span>
  );
}

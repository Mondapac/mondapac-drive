'use client';

import { Banner, Button, Dialog, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

/** A POST guarded against a double click, with its pending state. */
function useCommand(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  async function post<T>(path: string, body: object) {
    if (inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    const result = await callApi<T>('POST', path, body, csrfToken);
    inFlight.current = false;
    setPending(false);
    return result;
  }
  return { pending, post };
}

/**
 * Copies the recipient's tracking link (`tracking.link.issue`; the API audits each issue). The
 * link is a bearer link to the recipient's page, so it goes to the clipboard only, never on screen.
 */
export function CopyTrackingLink({
  deliveryId,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('deliveries.tracking');
  const root = useTranslations();
  const notify = useNotice();
  const { pending, post } = useCommand(csrfToken);
  async function copy() {
    const result = await post<{ url: string }>(`tracking/admin/deliveries/${deliveryId}/link`, {});
    if (result === null) return;
    if (!result.ok) {
      notify({ tone: 'critical', text: messageFor(root, result.failure.code, 'deliveries') });
      return;
    }
    try {
      await navigator.clipboard.writeText(result.body.url);
      notify({ tone: 'success', text: t('copied') });
    } catch {
      notify({ tone: 'critical', text: t('copy-failed') });
    }
  }
  return (
    <Button variant="primary" loading={pending} onClick={() => void copy()}>
      {t('copy')}
    </Button>
  );
}

/** Sends the recipient's tracking SMS again (`notifications.recipient-sms.resend`, audited). */
export function ResendRecipientSms({
  deliveryId,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('deliveries.sms');
  const root = useTranslations();
  const notify = useNotice();
  const { pending, post } = useCommand(csrfToken);
  async function resend() {
    const result = await post(
      `notifications/admin/deliveries/${deliveryId}/recipient-sms/resend`,
      {},
    );
    if (result === null) return;
    notify(
      result.ok
        ? { tone: 'success', text: t('sent') }
        : { tone: 'critical', text: messageFor(root, result.failure.code, 'deliveries') },
    );
  }
  return (
    <Button variant="secondary" loading={pending} onClick={() => void resend()}>
      {t('resend')}
    </Button>
  );
}

/**
 * Shows one proof photo (`delivery.proof.view`). The photo is read only when asked, through the
 * panel's same-origin relay, and each opening is audited and put on the timeline by the API. It
 * is shown from memory and its object URL released when the dialog closes; it is never cached.
 */
export function ProofPhotoButton({
  deliveryId,
  photoId,
  label,
}: {
  readonly deliveryId: string;
  readonly photoId: string;
  readonly label: string;
}) {
  const t = useTranslations('deliveries.proof');
  const root = useTranslations();
  const router = useRouter();
  const [url, setUrl] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url);
    },
    [url],
  );

  async function open() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    try {
      const response = await fetch(
        `/api/delivery/admin/deliveries/${deliveryId}/proof-photos/${photoId}`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      const type = (response.headers.get('content-type') ?? '').split(';')[0] ?? '';
      if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(type)) {
        const body = (await response.json().catch((): unknown => null)) as {
          code?: unknown;
        } | null;
        const code = typeof body?.code === 'string' ? body.code : 'unknown';
        setProblem(messageFor(root, code, 'deliveries'));
        return;
      }
      setUrl(URL.createObjectURL(new Blob([await response.arrayBuffer()], { type })));
      // The opening is on the timeline now.
      router.refresh();
    } catch {
      setProblem(messageFor(root, 'network', 'deliveries'));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <Button variant="secondary" loading={pending} onClick={() => void open()}>
        {label}
      </Button>
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      <Dialog
        open={url !== null}
        title={t('photo-title')}
        onClose={() => setUrl(null)}
        actions={
          <Button variant="secondary" onClick={() => setUrl(null)}>
            {t('close')}
          </Button>
        }
      >
        {url === null ? null : (
          <img src={url} alt={t('photo-alt')} className="max-h-[70dvh] w-full object-contain" />
        )}
      </Dialog>
    </>
  );
}

/** Adds an internal note to the delivery's timeline (`delivery.delivery.manage`). */
export function NoteForm({
  deliveryId,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('deliveries.timeline');
  const root = useTranslations();
  const router = useRouter();
  const { pending, post } = useCommand(csrfToken);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim() === '') {
      setError(t('note-required'));
      return;
    }
    const result = await post(`delivery/admin/deliveries/${deliveryId}/notes`, {
      body: text.trim(),
    });
    if (result === null) return;
    if (!result.ok) {
      setError(messageFor(root, result.failure.code, 'deliveries'));
      return;
    }
    setText('');
    setError(undefined);
    router.refresh();
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2 sm:flex-row sm:items-start"
    >
      <div className="sm:flex-1">
        <TextField
          label={t('note')}
          value={text}
          maxLength={1000}
          autoComplete="off"
          error={error}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="sm:pt-7">
        <Button type="submit" variant="secondary" loading={pending}>
          {t('add')}
        </Button>
      </div>
    </form>
  );
}

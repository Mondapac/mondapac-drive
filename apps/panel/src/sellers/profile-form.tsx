'use client';

import { Banner, Button, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { HOURS_MAX, NOTES_MAX, type SellerProfile } from './types.ts';

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * The ops profile of a seller (pickup hours and handover notes for couriers): plain text, saved
 * with the version that was read, so a second editor's save is refused instead of overwritten.
 * Without `delivery.seller.manage` the profile is shown read-only; the API checks the key again.
 */
export function SellerProfileForm({
  sellerKey,
  profile,
  canManage,
  csrfToken,
}: {
  readonly sellerKey: string;
  readonly profile: SellerProfile | null;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.profile');
  const all = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const id = useId();
  const [hours, setHours] = useState(profile?.hours ?? '');
  const [notes, setNotes] = useState(profile?.handoverNotes ?? '');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [hoursError, setHoursError] = useState<string | undefined>(undefined);
  const [notesError, setNotesError] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);

  if (!canManage) {
    return (
      <dl className="flex flex-col gap-3 text-sm">
        <div>
          <dt className="font-medium">{t('hours')}</dt>
          <dd className="text-fg-muted">{profile?.hours ?? t('none')}</dd>
        </div>
        <div>
          <dt className="font-medium">{t('notes')}</dt>
          <dd className="whitespace-pre-wrap break-words text-fg-muted">
            {profile?.handoverNotes ?? t('none')}
          </dd>
        </div>
      </dl>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const badHours = CONTROL.test(hours) || hours.includes('\n') ? t('bad-characters') : undefined;
    const badNotes = CONTROL.test(notes) ? t('bad-characters') : undefined;
    setHoursError(badHours);
    setNotesError(badNotes);
    if (badHours !== undefined || badNotes !== undefined) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'PUT',
      `delivery/admin/sellers/${encodeURIComponent(sellerKey)}/profile`,
      {
        hours: hours.trim() === '' ? null : hours.trim(),
        handoverNotes: notes.trim() === '' ? null : notes.trim(),
        expectedVersion: profile?.version ?? 0,
      },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(all, result.failure.code, 'sellers'));
      return;
    }
    notify({ tone: 'success', text: t('saved') });
    router.refresh();
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <TextField
        label={t('hours')}
        help={t('hours-help')}
        value={hours}
        maxLength={HOURS_MAX}
        error={hoursError}
        autoComplete="off"
        onChange={(event) => setHours(event.target.value)}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-notes`} className="text-sm font-medium text-fg">
          {t('notes')}
        </label>
        <textarea
          id={`${id}-notes`}
          rows={4}
          maxLength={NOTES_MAX}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          aria-describedby={`${id}-notes-help`}
          aria-invalid={notesError === undefined ? undefined : true}
          className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
        />
        <p id={`${id}-notes-help`} className="text-sm text-fg-muted">
          {t('notes-help', { used: notes.length, max: NOTES_MAX })}
        </p>
        {notesError === undefined ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {notesError}
          </p>
        )}
      </div>
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}

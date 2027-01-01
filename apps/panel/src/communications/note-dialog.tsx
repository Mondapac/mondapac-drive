'use client';

import { useTranslations } from 'next-intl';
import { DialogForm } from '../agents/dialog-form.tsx';
import { noteBody, NOTE_MAX } from './view.ts';

/** Resolve a reported message or close a relay request, with an optional note. */
export function NoteDialog({
  kind,
  id,
  name,
  csrfToken,
}: {
  readonly kind: 'resolve' | 'close';
  readonly id: string;
  /** The button's accessible name, telling rows apart. */
  readonly name: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('communications');
  const path =
    kind === 'resolve'
      ? `communications/admin/reports/${id}/resolve`
      : `communications/admin/relays/${id}/close`;
  return (
    <DialogForm
      errorScope="communications"
      path={path}
      csrfToken={csrfToken}
      copy={{
        button: t(`${kind}.button`),
        name,
        title: t(`${kind}.title`),
        intro: t(`${kind}.intro`),
        action: t(`${kind}.button`),
        cancel: t('cancel'),
        done: t(`${kind}.done`),
      }}
      fields={[{ kind: 'textarea', name: 'note', label: t('note'), maxLength: NOTE_MAX }]}
      check={(values) => ({ ok: true, body: noteBody(values['note'] ?? '') })}
    />
  );
}

'use client';

import { CheckboxRow, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CommandButton, SecretDialog } from './command.tsx';
import { FormDialog } from './form-dialog.tsx';
import { WEBHOOK_EVENTS } from './types.ts';

interface Secret {
  readonly key?: string;
  readonly secret?: string;
}

export function NewKeyButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('merchantPortal.developers.keys');
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <>
      <FormDialog<{ label: string }, Secret>
        variant="primary"
        button={t('new')}
        title={t('new-title')}
        action={t('create')}
        path="merchant-portal/keys"
        csrfToken={csrfToken}
        initial={{ label: '' }}
        check={(values) =>
          values.label.trim() === ''
            ? { error: t('label-required') }
            : { body: { label: values.label.trim() } }
        }
        onDone={(answer) => setSecret(answer.key ?? answer.secret ?? null)}
        fields={(values, set) => (
          <TextField
            label={t('label')}
            help={t('label-help')}
            maxLength={64}
            autoComplete="off"
            value={values.label}
            onChange={(event) => set({ label: event.target.value })}
          />
        )}
      />
      <SecretDialog
        title={t('issued-title')}
        body={t('issued-body')}
        label={t('issued-label')}
        secret={secret}
        onClose={() => setSecret(null)}
      />
    </>
  );
}

export function RevokeKeyButton({
  keyId,
  label,
  csrfToken,
}: {
  readonly keyId: string;
  readonly label: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.developers.keys');
  return (
    <CommandButton
      label={t('revoke')}
      name={t('revoke-of', { label })}
      path={`merchant-portal/keys/${keyId}/revoke`}
      csrfToken={csrfToken}
      done={t('revoked', { label })}
      confirm={{ title: t('revoke-of', { label }), body: t('revoke-body'), action: t('revoke') }}
    />
  );
}

function EventChecks({
  chosen,
  onChange,
}: {
  readonly chosen: readonly string[];
  readonly onChange: (events: readonly string[]) => void;
}) {
  const t = useTranslations('merchantPortal.developers.webhooks');
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium">{t('events')}</legend>
      {WEBHOOK_EVENTS.map((event) => (
        <CheckboxRow
          key={event}
          label={t(`event.${event.replace('.', '-')}`)}
          checked={chosen.includes(event)}
          onChange={(e) =>
            onChange(
              WEBHOOK_EVENTS.filter((item) =>
                item === event ? e.target.checked : chosen.includes(item),
              ),
            )
          }
        />
      ))}
    </fieldset>
  );
}

export function NewWebhookButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('merchantPortal.developers.webhooks');
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <>
      <FormDialog<{ url: string; events: readonly string[] }, Secret>
        variant="primary"
        button={t('new')}
        title={t('new-title')}
        action={t('create')}
        path="merchant-portal/webhooks"
        csrfToken={csrfToken}
        initial={{ url: '', events: [...WEBHOOK_EVENTS] }}
        check={(values) => {
          if (!values.url.trim().startsWith('https://')) return { error: t('url-https') };
          if (values.events.length === 0) return { error: t('events-required') };
          return { body: { url: values.url.trim(), eventTypes: values.events } };
        }}
        onDone={(answer) => setSecret(answer.secret ?? null)}
        fields={(values, set) => (
          <>
            <TextField
              label={t('url')}
              help={t('url-help')}
              type="url"
              dir="ltr"
              maxLength={2048}
              autoComplete="off"
              value={values.url}
              onChange={(event) => set({ url: event.target.value })}
            />
            <EventChecks chosen={values.events} onChange={(events) => set({ events })} />
          </>
        )}
      />
      <SecretDialog
        title={t('secret-title')}
        body={t('secret-body')}
        label={t('secret-label')}
        secret={secret}
        onClose={() => setSecret(null)}
      />
    </>
  );
}

export function WebhookActions({
  id,
  url,
  eventTypes,
  csrfToken,
}: {
  readonly id: string;
  readonly url: string;
  readonly eventTypes: readonly string[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.developers.webhooks');
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap justify-end gap-2">
      <FormDialog<{ events: readonly string[] }>
        button={t('edit')}
        name={t('edit-of', { url })}
        title={t('edit-of', { url })}
        action={t('save')}
        method="PUT"
        path={`merchant-portal/webhooks/${id}/event-types`}
        csrfToken={csrfToken}
        done={t('saved')}
        initial={{ events: eventTypes }}
        check={(values) =>
          values.events.length === 0
            ? { error: t('events-required') }
            : { body: { eventTypes: values.events } }
        }
        fields={(values, set) => (
          <EventChecks chosen={values.events} onChange={(events) => set({ events })} />
        )}
      />
      <CommandButton<Secret>
        label={t('rotate')}
        name={t('rotate-of', { url })}
        path={`merchant-portal/webhooks/${id}/rotate-secret`}
        csrfToken={csrfToken}
        onDone={(answer) => setSecret(answer.secret ?? null)}
        confirm={{ title: t('rotate-of', { url }), body: t('rotate-body'), action: t('rotate') }}
      />
      <CommandButton
        label={t('disable')}
        name={t('disable-of', { url })}
        path={`merchant-portal/webhooks/${id}/disable`}
        csrfToken={csrfToken}
        done={t('disabled')}
        confirm={{ title: t('disable-of', { url }), body: t('disable-body'), action: t('disable') }}
      />
      <SecretDialog
        title={t('secret-title')}
        body={t('secret-body')}
        label={t('secret-label')}
        secret={secret}
        onClose={() => setSecret(null)}
      />
    </span>
  );
}

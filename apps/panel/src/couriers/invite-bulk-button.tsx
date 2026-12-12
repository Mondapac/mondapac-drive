'use client';

import { Button } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { looksLikeAddress, MAX_BULK_INVITES, parseAddresses } from './presence.ts';
import { SequenceDialog } from './sequence-dialog.tsx';

/**
 * "Invite couriers": several addresses, one per line (at most 20), each sent through the
 * existing invitation route in turn. The invitation budget (429) stops the run; the dialog then
 * says which addresses were sent, which were not and which were never tried.
 */
export function InviteBulkButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('roster.invite');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const id = useId();
  const addresses = parseAddresses(text);
  return (
    <>
      <Button
        onClick={() => {
          setText('');
          setOpen(true);
        }}
      >
        {t('button')}
      </Button>
      {open ? (
        <SequenceDialog
          open
          formId={`invite-bulk-${id}`}
          errorScope="roster.invite"
          onClose={() => setOpen(false)}
          title={t('title')}
          intro={t('intro', { max: MAX_BULK_INVITES })}
          action={t('action')}
          doneLabel={t('sent')}
          skippedLabel={t('skipped')}
          items={addresses.map((address) => ({ key: address, label: address }))}
          valid={() => {
            if (addresses.length === 0) return t('error.none');
            if (addresses.length > MAX_BULK_INVITES) {
              return t('error.too-many', { max: MAX_BULK_INVITES });
            }
            const wrong = addresses.find((address) => !looksLikeAddress(address));
            return wrong === undefined ? null : t('error.address', { address: wrong });
          }}
          call={(item) =>
            callApi('POST', 'identity/admin/couriers/invitations', { email: item.label }, csrfToken)
          }
          fields={
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-addresses`} className="text-sm font-medium text-fg">
                {t('label')}
              </label>
              <textarea
                id={`${id}-addresses`}
                rows={6}
                value={text}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setText(event.target.value)}
                aria-describedby={`${id}-help`}
                className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
              />
              <p id={`${id}-help`} className="text-sm text-fg-muted" aria-live="polite">
                {t('help', { count: addresses.length, max: MAX_BULK_INVITES })}
              </p>
            </div>
          }
        />
      ) : null}
    </>
  );
}

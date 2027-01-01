'use client';

import { Button, Select, TextField } from '@mondapac-drive/ui';
import { useState } from 'react';
import { CommandDialog } from './command-dialog.tsx';
import { useCommand } from './command.ts';
import type { PaymentAccountDetail } from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Open account": the merchants without one, or a merchant id when the session may not read the
 * merchant list. The new account opens on its own page.
 */
export function OpenAccountButton({
  merchants,
  csrfToken,
}: {
  /** Null: the merchant list could not be read. */
  readonly merchants: readonly { readonly id: string; readonly name: string }[] | null;
  readonly csrfToken: string;
}) {
  const { t, router, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const [open, setOpen] = useState(false);
  const [merchantId, setMerchantId] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function submit(): Promise<void> {
    const id = merchantId.trim();
    if (!UUID.test(id)) {
      setError(t(merchants === null ? 'payments.open.id-error' : 'payments.open.choose-error'));
      return;
    }
    const result = await run<PaymentAccountDetail>('POST', 'accounts', { merchantId: id });
    if (result === null) return;
    setOpen(false);
    notify({ tone: 'success', text: t('payments.open.done') });
    router.push(`/billing/accounts/${id}`);
  }

  return (
    <>
      <Button
        onClick={() => {
          setMerchantId('');
          setError(undefined);
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.open.button')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.open.title')}
        submit={t('payments.open.button')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.open.body')}</p>
        {merchants === null ? (
          <TextField
            label={t('payments.open.merchant-id')}
            value={merchantId}
            error={error}
            onChange={(event) => {
              setMerchantId(event.target.value);
              setError(undefined);
            }}
          />
        ) : (
          <Select
            label={t('payments.label.merchant')}
            placeholder={t('payments.open.choose')}
            options={merchants.map((row) => ({ value: row.id, label: row.name }))}
            value={merchantId}
            error={error}
            onChange={(event) => {
              setMerchantId(event.target.value);
              setError(undefined);
            }}
          />
        )}
      </CommandDialog>
    </>
  );
}

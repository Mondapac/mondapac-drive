'use client';

import { TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { EMAIL } from '../merchant-portal/form-check.ts';
import { FormDialog } from '../merchant-portal/form-dialog.tsx';

/** Invite a merchant's owner to the portal (merchant-portal.merchant.review). */
export function InviteOwnerButton({
  merchantId,
  name,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly name: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchants.owner');
  return (
    <FormDialog
      button={t('button')}
      name={t('title', { name })}
      title={t('title', { name })}
      action={t('send')}
      path={`merchant-portal/admin/merchants/${merchantId}/invite-owner`}
      csrfToken={csrfToken}
      done={t('done', { name })}
      initial={{ email: '', displayName: '' }}
      check={(values) => {
        if (values.displayName.trim() === '') return { error: t('name-required') };
        if (!EMAIL.test(values.email.trim())) return { error: t('email-invalid') };
        return {
          body: { email: values.email.trim(), displayName: values.displayName.trim() },
        };
      }}
      fields={(values, set) => (
        <>
          <TextField
            label={t('name')}
            maxLength={100}
            autoComplete="off"
            value={values.displayName}
            onChange={(event) => set({ displayName: event.target.value })}
          />
          <TextField
            label={t('email')}
            type="email"
            autoComplete="off"
            value={values.email}
            onChange={(event) => set({ email: event.target.value })}
          />
        </>
      )}
    />
  );
}

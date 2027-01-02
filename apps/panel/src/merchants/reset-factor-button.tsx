'use client';

import { TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { EMAIL } from '../merchant-portal/form-check.ts';
import { FormDialog } from '../merchant-portal/form-dialog.tsx';

/**
 * Turn off a store person's two-step sign-in and end their sessions, for someone who lost their
 * authenticator app (merchant-portal.merchant.review; audited by the API).
 */
export function ResetFactorButton({
  merchantId,
  name,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly name: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchants.reset-factor');
  return (
    <FormDialog
      button={t('button')}
      name={t('title', { name })}
      title={t('title', { name })}
      action={t('send')}
      path={`merchant-portal/admin/merchants/${merchantId}/reset-second-factor`}
      csrfToken={csrfToken}
      done={t('done')}
      variant="secondary"
      initial={{ email: '' }}
      check={(values) =>
        EMAIL.test(values.email.trim())
          ? { body: { email: values.email.trim() } }
          : { error: t('email-invalid') }
      }
      fields={(values, set) => (
        <TextField
          label={t('email')}
          type="email"
          autoComplete="off"
          value={values.email}
          onChange={(event) => set({ email: event.target.value })}
        />
      )}
    />
  );
}

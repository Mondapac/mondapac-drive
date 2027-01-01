import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { ResetPasswordForm } from '../../../../src/merchant-portal/auth-forms.tsx';
import { panelConfig } from '../../../../src/server/config.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.reset');
  return { title: t('title') };
}

export default async function ResetPasswordPage() {
  const t = await getTranslations('merchantPortal.reset');
  const { passwordMinLength, passwordMaxLength } = panelConfig();
  return (
    <MerchantAuthFrame title={t('title')}>
      <ResetPasswordForm passwordMin={passwordMinLength} passwordMax={passwordMaxLength} />
    </MerchantAuthFrame>
  );
}

import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { ForgotPasswordForm } from '../../../../src/merchant-portal/auth-forms.tsx';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.forgot');
  return { title: t('title') };
}

export default async function ForgotPasswordPage() {
  const t = await getTranslations('merchantPortal.forgot');

  return (
    <MerchantAuthFrame title={t('title')}>
      <ForgotPasswordForm />
    </MerchantAuthFrame>
  );
}

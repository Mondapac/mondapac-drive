import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { VerifyEmail } from '../../../../src/merchant-portal/auth-forms.tsx';
import { panelConfig } from '../../../../src/server/config.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.verify');
  return { title: t('title') };
}

export default async function VerifyEmailPage() {
  const t = await getTranslations('merchantPortal.verify');
  const { passwordMinLength, passwordMaxLength } = panelConfig();
  return (
    <MerchantAuthFrame title={t('title')}>
      <VerifyEmail passwordMin={passwordMinLength} passwordMax={passwordMaxLength} />
    </MerchantAuthFrame>
  );
}

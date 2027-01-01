import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { AcceptInvitation } from '../../../../src/merchant-portal/auth-forms.tsx';
import { panelConfig } from '../../../../src/server/config.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.invitation');
  return { title: t('title') };
}

export default async function AcceptInvitationPage() {
  const t = await getTranslations('merchantPortal.invitation');
  const { passwordMinLength, passwordMaxLength } = panelConfig();
  return (
    <MerchantAuthFrame title={t('title')}>
      <AcceptInvitation passwordMin={passwordMinLength} passwordMax={passwordMaxLength} />
    </MerchantAuthFrame>
  );
}

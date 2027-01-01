import { Banner, LoadError } from '@mondapac-drive/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { SignUpForm } from '../../../../src/merchant-portal/auth-forms.tsx';
import { publicConfig } from '../../../../src/merchant-portal/session.ts';
import { panelConfig } from '../../../../src/server/config.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.sign-up');
  return { title: t('title') };
}

export default async function MerchantSignUpPage() {
  const t = await getTranslations();
  const config = await publicConfig();
  const { passwordMinLength, passwordMaxLength } = panelConfig();
  const mode = config?.signUpMode;
  return (
    <MerchantAuthFrame title={t('merchantPortal.sign-up.title')}>
      {config === null ? (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      ) : mode === 'approval' || mode === 'open' ? (
        <SignUpForm
          config={config}
          passwordMin={passwordMinLength}
          passwordMax={passwordMaxLength}
        />
      ) : (
        <>
          <Banner tone="info">
            {t(`merchantPortal.sign-up.${mode === 'invite' ? 'invite-only' : 'closed'}`)}
          </Banner>
          <Link href="/merchant/sign-in" className="text-sm text-link hover:underline">
            {t('identity.common.action.back-to-sign-in')}
          </Link>
        </>
      )}
    </MerchantAuthFrame>
  );
}

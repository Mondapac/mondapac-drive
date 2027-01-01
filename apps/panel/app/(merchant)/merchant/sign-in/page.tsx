import { getTranslations } from 'next-intl/server';
import { MerchantAuthFrame } from '../../../../src/merchant-portal/auth-frame.tsx';
import { SignInForm, type SignInNotice } from '../../../../src/merchant-portal/auth-forms.tsx';
import { publicConfig } from '../../../../src/merchant-portal/session.ts';

const NOTICES: readonly SignInNotice[] = [
  'session-ended',
  'signed-out',
  'password-changed',
  'account-ready',
  'verified',
  'joined',
];

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.sign-in');
  return { title: t('page-title') };
}

export default async function MerchantSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('merchantPortal.sign-in');
  const { notice } = await searchParams;
  const mode = (await publicConfig())?.signUpMode;
  return (
    <MerchantAuthFrame title={t('title')}>
      <SignInForm
        notice={NOTICES.find((candidate) => candidate === notice) ?? null}
        signUpOpen={mode === 'approval' || mode === 'open'}
      />
    </MerchantAuthFrame>
  );
}

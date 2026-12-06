'use client';

import { AccountMenu, type ThemeChoice } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { callApi } from '../api/client.ts';

/** The portal's account menu: who is signed in, the theme and sign-out (agent population). */
export function AgentMenu({
  name,
  email,
  theme,
  csrfToken,
}: {
  readonly name: string;
  readonly email: string;
  readonly theme: ThemeChoice;
  readonly csrfToken: string;
}) {
  const t = useTranslations('account-menu');
  const themeT = useTranslations('theme');
  const router = useRouter();

  async function signOut(): Promise<boolean> {
    const result = await callApi('POST', 'identity/agent/sign-out', {}, csrfToken);
    if (result.ok || result.failure.status === 401) {
      router.replace('/agent/sign-in?notice=signed-out');
      router.refresh();
      return true;
    }
    return false;
  }

  return (
    <AccountMenu
      name={name}
      email={email}
      links={[]}
      theme={theme}
      labels={{
        trigger: t('trigger', { name }),
        pages: t('pages'),
        theme: themeT('menu'),
        system: themeT('system'),
        light: themeT('light'),
        dark: themeT('dark'),
        signOut: t('sign-out'),
        signingOut: t('signing-out'),
      }}
      onSignOut={signOut}
      signOutError={t('sign-out-failed')}
    />
  );
}

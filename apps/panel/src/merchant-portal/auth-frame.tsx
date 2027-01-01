import { AuthLayout } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { panelConfig } from '../server/config.ts';
import { supportEmail } from '../server/support-email.ts';

/** The Auth template for the merchant portal. */
export async function MerchantAuthFrame({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const t = await getTranslations('merchantPortal');
  const panel = await getTranslations('panel');
  const email = await supportEmail();
  return (
    <AuthLayout
      panel="seller"
      badge={t('badge')}
      title={title}
      marketName={panel('market', { marketName: panelConfig().marketName })}
      supportLine={panel('support', { supportEmail: email })}
      showcaseTitle={t('showcase.title')}
      showcaseCards={(['one', 'two', 'three'] as const).map((key) => ({
        name: t(`showcase.cards.${key}.name`),
        detail: t(`showcase.cards.${key}.detail`),
      }))}
    >
      {children}
    </AuthLayout>
  );
}

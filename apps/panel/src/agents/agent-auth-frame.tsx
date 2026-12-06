import { AuthLayout } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { panelConfig } from '../server/config.ts';
import { supportEmail } from '../server/support-email.ts';

/** The Auth template for the agent portal: the agent badge and the portal's own showcase. */
export async function AgentAuthFrame({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const t = await getTranslations();
  const email = await supportEmail();
  return (
    <AuthLayout
      panel="seller"
      badge={t('portal.badge')}
      title={title}
      marketName={t('panel.market', { marketName: panelConfig().marketName })}
      supportLine={t('panel.support', { supportEmail: email })}
      showcaseTitle={t('portal.showcase.title')}
      showcaseCards={(['one', 'two', 'three'] as const).map((key) => ({
        name: t(`portal.showcase.cards.${key}.name`),
        detail: t(`portal.showcase.cards.${key}.detail`),
      }))}
    >
      {children}
    </AuthLayout>
  );
}

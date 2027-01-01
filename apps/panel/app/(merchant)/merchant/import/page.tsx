import { getTranslations } from 'next-intl/server';
import { ImportPanel } from '../../../../src/merchant-portal/import-panel.tsx';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.import');
  return { title: t('title') };
}

export default async function MerchantImportPage() {
  const t = await getTranslations('merchantPortal.import');
  return (
    <PortalPage
      screen="import"
      title={t('title')}
      intro={t('intro')}
      render={({ session, me }) =>
        Promise.resolve(
          <ImportPanel maxRows={me.limits.maxImportRows ?? null} csrfToken={session.csrfToken} />,
        )
      }
    />
  );
}

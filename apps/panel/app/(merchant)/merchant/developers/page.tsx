import { getTranslations } from 'next-intl/server';
import { DevelopersView } from '../../../../src/merchant-portal/developers-view.tsx';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.developers');
  return { title: t('title') };
}

export default async function MerchantDevelopersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('merchantPortal.developers');
  const { tab } = await searchParams;
  return (
    <PortalPage
      screen="developers"
      title={t('title')}
      render={({ session, role, me }) =>
        Promise.resolve(
          <DevelopersView
            tab={typeof tab === 'string' ? tab : ''}
            role={role}
            features={me.features}
            csrfToken={session.csrfToken}
          />,
        )
      }
    />
  );
}

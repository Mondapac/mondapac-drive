import { getTranslations } from 'next-intl/server';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';
import { TeamView } from '../../../../src/merchant-portal/team-view.tsx';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.team');
  return { title: t('title') };
}

export default async function MerchantTeamPage() {
  const t = await getTranslations('merchantPortal.team');
  return (
    <PortalPage
      screen="team"
      title={t('title')}
      intro={t('intro')}
      render={({ session }) => Promise.resolve(<TeamView session={session} />)}
    />
  );
}

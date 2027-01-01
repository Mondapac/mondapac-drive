import { Card } from '@mondapac-drive/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  BusinessDetailsButton,
  SecondFactorCard,
} from '../../../../src/merchant-portal/account-forms.tsx';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';
import { publicConfig } from '../../../../src/merchant-portal/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.account');
  return { title: t('title') };
}

export default async function MerchantAccountPage() {
  const t = await getTranslations('merchantPortal');
  return (
    <PortalPage
      screen="account"
      title={t('account.title')}
      render={async ({ session, me, role }) => {
        const mode = (await publicConfig())?.secondFactor ?? 'optional';
        const row = (label: string, value: string) => (
          <div>
            <dt className="text-sm text-fg-muted">{label}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        );
        return (
          <div className="flex max-w-2xl flex-col gap-4">
            <Card title={t('account.you')}>
              <dl className="flex flex-col gap-3">
                {row(t('account.name'), session.displayName)}
                {row(t('account.email'), session.email)}
                {row(t('team.role'), t(`team.roles.${role}`))}
              </dl>
              <Link href="/merchant/forgot-password" className="text-link underline">
                {t('account.change-password')}
              </Link>
            </Card>
            <Card title={t('account.business.title')}>
              <dl className="flex flex-col gap-3">
                {row(t('account.business.name'), me.merchant.name)}
                {me.merchant.businessNumber === null
                  ? null
                  : row(t('account.business.number'), me.merchant.businessNumber)}
              </dl>
              {role === 'owner' ? (
                <div>
                  <BusinessDetailsButton
                    name={me.merchant.name}
                    phone={me.merchant.contactPhone ?? ''}
                    csrfToken={session.csrfToken}
                  />
                </div>
              ) : null}
            </Card>
            {mode === 'off' && !session.secondFactor ? null : (
              <SecondFactorCard
                enrolled={session.secondFactor}
                required={mode === 'required'}
                csrfToken={session.csrfToken}
              />
            )}
          </div>
        );
      }}
    />
  );
}

import { BackLink, DashboardCard, LinkButton, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { SellerProfileForm } from '../../../../src/sellers/profile-form.tsx';
import { scorecardHref } from '../../../../src/sellers/scorecard.ts';
import { sellerDeliveriesHref, sellerKeyFromSegment } from '../../../../src/sellers/query.ts';
import { LatePickupsTable, SellerDays, SellerStats } from '../../../../src/sellers/seller-view.tsx';
import {
  DEFAULT_SELLER_RANGE,
  SELLER_KEYS,
  SELLER_RANGES,
  type SellerDetail,
} from '../../../../src/sellers/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { formatInstant } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('sellers.detail.title') };
}

/**
 * One seller (package 67): the pickup address, the window's figures, deliveries per day, the
 * ops profile couriers see at pickup, the newest late pickups and a link to the seller's
 * deliveries. The profile form shows only with `delivery.seller.manage`.
 */
export default async function SellerPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly sellerKey: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { sellerKey: segment } = await params;
  const sellerKey = sellerKeyFromSegment(segment);
  if (sellerKey === null) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(SELLER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={t('sellers.detail.title')}>
        <NoAccess scope="sellers" />
      </AdminShell>
    );
  }
  const raw = (await searchParams)['days'];
  const asked = Number(typeof raw === 'string' ? raw : '');
  const days = SELLER_RANGES.find((range) => range === asked) ?? DEFAULT_SELLER_RANGE;
  const result = await serverGet<SellerDetail>(
    `delivery/admin/sellers/${encodeURIComponent(sellerKey)}?days=${days}`,
  );
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (result.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="sellers" title={t('sellers.detail.title')}>
        <BackLink href="/sellers" label={t('sellers.back')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const { seller, profile, latePickups, byDay } = result.body;
  return (
    <AdminShell session={session} activeId="sellers" title={seller.name}>
      <NoticeProvider>
        <BackLink href="/sellers" label={t('sellers.back')} />
        <div className="mb-4 mt-2 flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="break-words text-2xl font-semibold">{seller.name}</h1>
            <p className="text-fg-muted">
              {t('sellers.detail.pickup', {
                address: [seller.pickupAddress, seller.pickupSuburb, seller.pickupPostcode]
                  .filter((part) => part !== null && part !== '')
                  .join(', '),
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LinkButton
              variant="secondary"
              href={scorecardHref({ period: 'week', seller: seller.sellerKey })}
            >
              {t('sellers.scorecard.see')}
            </LinkButton>
            <LinkButton variant="secondary" href={sellerDeliveriesHref(seller.name)}>
              {t('sellers.detail.see-deliveries')}
            </LinkButton>
          </div>
        </div>
        <div className="mb-6">
          <SellerStats seller={seller} days={days} />
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <DashboardCard
            id="seller-days"
            title={t('sellers.days.title')}
            scope={t('sellers.window', { days })}
          >
            <div className="p-4">
              <SellerDays days={byDay} />
            </div>
          </DashboardCard>
          <DashboardCard
            id="seller-profile"
            title={t('sellers.profile.title')}
            scope={
              profile === null
                ? t('sellers.profile.never')
                : t('sellers.profile.updated', {
                    when: formatInstant(profile.updatedAt, locale, zone),
                  })
            }
          >
            <div className="p-4">
              <SellerProfileForm
                sellerKey={seller.sellerKey}
                profile={profile}
                canManage={keys.has(SELLER_KEYS.manage)}
                csrfToken={session.csrfToken}
              />
            </div>
          </DashboardCard>
        </div>
        <div className="mt-6">
          <DashboardCard
            id="seller-late"
            title={t('sellers.late.title')}
            scope={t('sellers.late.scope')}
          >
            <div className="p-4">
              <LatePickupsTable pickups={latePickups} />
            </div>
          </DashboardCard>
        </div>
      </NoticeProvider>
    </AdminShell>
  );
}

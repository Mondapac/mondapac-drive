import { LinkButton, LoadError, StatCard, StatGrid } from '@mondapac-drive/ui';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { DeliveriesTable } from '../../../src/merchant-portal/deliveries-table.tsx';
import { PortalPage } from '../../../src/merchant-portal/page.tsx';
import {
  apiPath,
  listHref,
  listQueryOf,
  type ListQuery,
} from '../../../src/merchant-portal/query.ts';
import type { DeliveryPage } from '../../../src/merchant-portal/types.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { tomorrowIn } from '../../../src/settings/when.ts';

/** The counts are read as one page of at most this many rows; more shows as "100+". */
const COUNT_LIMIT = 100;

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.home');
  return { title: t('title') };
}

export default async function MerchantHomePage() {
  const t = await getTranslations();
  const zone = await getTimeZone();
  return (
    <PortalPage
      screen="home"
      title={t('merchantPortal.home.title')}
      render={async ({ role }) => {
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const today = tomorrowIn(zone, yesterday).slice(0, 10);
        const all = listQueryOf({});
        const queries: Readonly<Record<'active' | 'waiting' | 'today', ListQuery>> = {
          active: { ...all, tab: 'active' },
          waiting: { ...all, tab: 'waiting' },
          today: { ...all, from: today },
        };
        const [recent, ...counts] = await Promise.all([
          serverGet<DeliveryPage>(apiPath(all, 5)),
          ...Object.values(queries).map((query) =>
            serverGet<DeliveryPage>(apiPath(query, COUNT_LIMIT)),
          ),
        ]);
        const countText = (read: (typeof counts)[number] | undefined) => {
          if (read?.kind !== 'ok') return '-';
          const more = (read.body.next_cursor ?? read.body.nextCursor ?? null) !== null;
          return `${read.body.data.length}${more ? '+' : ''}`;
        };
        return (
          <div className="flex flex-col gap-6">
            {role === 'viewer' ? null : (
              <div>
                <LinkButton href="/merchant/book">{t('merchantPortal.nav.book')}</LinkButton>
              </div>
            )}
            <StatGrid label={t('merchantPortal.home.figures')}>
              {(['active', 'waiting', 'today'] as const).map((key, index) => (
                <StatCard
                  key={key}
                  icon={key === 'active' ? 'truck' : key === 'waiting' ? 'clock' : 'package'}
                  label={t(`merchantPortal.home.${key}`)}
                  value={countText(counts[index])}
                  scope={t(`merchantPortal.home.${key}-scope`)}
                  href={listHref(queries[key])}
                />
              ))}
            </StatGrid>
            <section aria-labelledby="recent" className="flex flex-col gap-3">
              <h2 id="recent" className="text-lg font-semibold">
                {t('merchantPortal.home.recent')}
              </h2>
              {recent.kind === 'ok' ? (
                <DeliveriesTable rows={recent.body.data} emptyKey="none" />
              ) : (
                <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
              )}
            </section>
          </div>
        );
      }}
    />
  );
}

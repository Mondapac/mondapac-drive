import { Button, LinkButton, LoadError, Tabs, TextField } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { DeliveriesTable } from '../../../../src/merchant-portal/deliveries-table.tsx';
import { PortalPage } from '../../../../src/merchant-portal/page.tsx';
import { apiPath, listHref, listQueryOf, TAB_IDS } from '../../../../src/merchant-portal/query.ts';
import type { DeliveryPage } from '../../../../src/merchant-portal/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.deliveries');
  return { title: t('title') };
}

export default async function MerchantDeliveriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const query = listQueryOf(await searchParams);
  return (
    <PortalPage
      screen="deliveries"
      title={t('merchantPortal.deliveries.title')}
      render={async () => {
        const read = await serverGet<DeliveryPage>(apiPath(query));
        const filtered =
          query.tab !== 'all' || query.q !== '' || query.from !== '' || query.to !== '';
        const next =
          read.kind === 'ok' ? (read.body.next_cursor ?? read.body.nextCursor ?? null) : null;
        return (
          <>
            <div className="mb-4">
              <Tabs
                label={t('merchantPortal.deliveries.tabs')}
                activeId={query.tab}
                items={TAB_IDS.map((id) => ({
                  id,
                  href: listHref({ ...query, tab: id, after: '' }),
                  label: t(`deliveries.filter.${id}`),
                }))}
              />
            </div>
            <form
              method="get"
              action="/merchant/deliveries"
              role="search"
              className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto_auto] md:items-end"
            >
              {query.tab === 'all' ? null : <input type="hidden" name="tab" value={query.tab} />}
              <TextField
                name="q"
                type="search"
                label={t('merchantPortal.deliveries.search')}
                defaultValue={query.q}
                maxLength={100}
                autoComplete="off"
              />
              <TextField
                name="from"
                type="date"
                label={t('merchantPortal.deliveries.from')}
                defaultValue={query.from}
              />
              <TextField
                name="to"
                type="date"
                label={t('merchantPortal.deliveries.to')}
                defaultValue={query.to}
              />
              <Button type="submit">{t('merchantPortal.deliveries.apply')}</Button>
            </form>
            {read.kind === 'ok' ? (
              <DeliveriesTable rows={read.body.data} emptyKey={filtered ? 'filtered' : 'none'} />
            ) : (
              <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
            )}
            <div className="mt-4 flex gap-2">
              {query.after === '' ? null : (
                <LinkButton variant="secondary" href={listHref({ ...query, after: '' })}>
                  {t('merchantPortal.deliveries.newest')}
                </LinkButton>
              )}
              {next === null ? null : (
                <LinkButton variant="secondary" href={listHref({ ...query, after: next })}>
                  {t('merchantPortal.deliveries.older')}
                </LinkButton>
              )}
            </div>
          </>
        );
      }}
    />
  );
}

import { Button, LinkButton, LoadError, Select, Tabs, TextField } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import {
  parseSellerQuery,
  SELLER_SORTS,
  sellersApiPath,
  sellersHref,
  sortSellers,
} from '../../../src/sellers/query.ts';
import { SellersTable } from '../../../src/sellers/sellers-table.tsx';
import { SELLER_KEYS, SELLER_RANGES, type SellerList } from '../../../src/sellers/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('sellers.title') };
}

/**
 * The marketplace's sellers (package 67, `delivery.seller.view`): the pickup points built from
 * bookings, over the last 7, 30 or 90 days. Search, range and sort live in the URL (a GET form,
 * no script); the API reads at most 10,000 bookings and says when it stopped.
 */
export default async function SellersPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('sellers.title');
  if (!new Set(session.permissionKeys).has(SELLER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="sellers" />
      </AdminShell>
    );
  }
  const query = parseSellerQuery(await searchParams);
  const result = await serverGet<SellerList>(sellersApiPath(query));
  if (result.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="sellers" title={title}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t('sellers.intro')}</p>
        </div>
        <LinkButton variant="secondary" href="/seller-scorecard">
          {t('sellers.scorecard.title')}
        </LinkButton>
      </div>
      <div className="mb-4">
        <Tabs
          label={t('sellers.range.label')}
          activeId={String(query.days)}
          items={SELLER_RANGES.map((days) => ({
            id: String(days),
            href: sellersHref({ ...query, days }),
            label: t('sellers.range.days', { days }),
          }))}
        />
      </div>
      <form method="get" action="/sellers" role="search" className="mb-4 flex flex-col gap-3">
        <input type="hidden" name="days" value={query.days} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:flex-1">
            <TextField
              name="q"
              type="search"
              label={t('sellers.search.label')}
              help={t('sellers.search.help')}
              defaultValue={query.q ?? ''}
              maxLength={120}
              autoComplete="off"
            />
          </div>
          <div className="sm:w-64">
            <Select
              name="sort"
              label={t('sellers.sort.label')}
              defaultValue={query.sort}
              options={SELLER_SORTS.map((value) => ({
                value,
                label: t(`sellers.sort.${value}`),
              }))}
            />
          </div>
          <Button type="submit" variant="primary">
            {t('sellers.search.submit')}
          </Button>
        </div>
      </form>
      {result.kind === 'ok' ? (
        <>
          {result.body.truncated ? (
            <p role="status" className="mb-3 rounded-lg border border-line bg-muted p-3 text-sm">
              {t('sellers.truncated', { days: query.days })}
            </p>
          ) : null}
          <SellersTable
            sellers={sortSellers(result.body.sellers, query.sort)}
            days={query.days}
            searching={query.q !== null}
          />
        </>
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </AdminShell>
  );
}

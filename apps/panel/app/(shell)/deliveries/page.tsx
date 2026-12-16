import { LoadError } from '@mondapac-drive/ui';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { COLUMNS_COOKIE, columnsFrom } from '../../../src/deliveries/columns.ts';
import { DISPATCH_PERMISSION } from '../../../src/deliveries/dispatch-job.ts';
import { parseListFilter } from '../../../src/deliveries/filters.ts';
import { readCounts, readListPage } from '../../../src/deliveries/list-page.ts';
import { DeliveryListView } from '../../../src/deliveries/list-view.tsx';
import { namesFor } from '../../../src/deliveries/names.ts';
import type { DeliveryCounts, DeliveryRowPage } from '../../../src/deliveries/types.ts';
import { deliveryZone } from '../../../src/deliveries/zone.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { PERMISSION } from '../../../src/ops/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('deliveries.title') };
}

/** The Market this panel host serves (the saved filters are kept per Market). */
async function panelMarket(): Promise<string> {
  return panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
}

export default async function DeliveriesPage({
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
  const keys = new Set(session.permissionKeys);
  const title = t('deliveries.title');
  if (!keys.has(PERMISSION.deliveryView)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="deliveries" />
      </AdminShell>
    );
  }
  const filter = parseListFilter(await searchParams);
  const [page, counts, names] = await Promise.all([
    readListPage(filter, (path) => serverGet<DeliveryRowPage>(path)),
    readCounts(filter, (path) => serverGet<DeliveryCounts>(path)),
    namesFor(keys),
  ]);
  if (page.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="deliveries" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('deliveries.intro')}</p>
      </div>
      <DeliveryListView
        filter={filter}
        page={page}
        counts={counts}
        couriers={names.couriers}
        merchants={names.merchants}
        zone={await deliveryZone()}
        saved={{ market: await panelMarket(), accountId: session.accountId }}
        columns={columnsFrom((await cookies()).get(COLUMNS_COOKIE)?.value)}
        bulk={{
          canAssign: keys.has(DISPATCH_PERMISSION.jobAssign),
          couriers: names.activeCouriers,
          csrfToken: session.csrfToken,
        }}
      />
    </AdminShell>
  );
}

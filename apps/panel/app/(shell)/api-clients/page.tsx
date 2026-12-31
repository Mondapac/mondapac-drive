import { Button, LoadError, Select, TextField } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ApiOffBanner } from '../../../src/api-clients/api-off-banner.tsx';
import { ClientsTable } from '../../../src/api-clients/clients-table.tsx';
import {
  CLIENT_SORTS,
  parseClientQuery,
  searchMerchants,
  sortClients,
} from '../../../src/api-clients/query.ts';
import { readApiSettings, readKeyCounts } from '../../../src/api-clients/reads.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { PERMISSION, type Merchant } from '../../../src/ops/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { readSubscriptions } from '../../../src/webhooks/subscriptions.ts';
import { WEBHOOK_PERMISSION } from '../../../src/webhooks/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('api-clients.title') };
}

/**
 * The clients of the public API (package 104, `identity.merchant.view`): every merchant with its
 * status, active keys and webhook endpoints. Search and sort live in the URL (a GET form).
 */
export default async function ApiClientsPage({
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
  const title = t('api-clients.title');
  if (!keys.has(PERMISSION.merchantView)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="api-clients" />
      </AdminShell>
    );
  }
  const query = parseClientQuery(await searchParams);
  const [merchants, subscriptions, settings] = await Promise.all([
    serverGet<{ readonly items: readonly Merchant[] }>('identity/admin/merchants'),
    keys.has(WEBHOOK_PERMISSION.subscriptionView) ? readSubscriptions() : Promise.resolve(null),
    readApiSettings(session.permissionKeys),
  ]);
  if (merchants.kind === 'signed-out') redirect('/session-ended');
  const found = merchants.kind === 'ok' ? searchMerchants(merchants.body.items, query.q) : [];
  const keyCounts = await readKeyCounts(found);
  const rows = found.map((merchant) => ({
    merchant,
    activeKeys: keyCounts.get(merchant.merchantId) ?? null,
    endpoints:
      subscriptions === null
        ? null
        : subscriptions.filter((row) => row.merchantId === merchant.merchantId).length,
  }));
  return (
    <AdminShell session={session} activeId="api-clients" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('api-clients.intro')}</p>
      </div>
      {settings.enabled === false ? <ApiOffBanner /> : null}
      <form
        method="get"
        action="/api-clients"
        role="search"
        className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="sm:flex-1">
          <TextField
            name="q"
            type="search"
            label={t('api-clients.search.label')}
            defaultValue={query.q ?? ''}
            maxLength={100}
            autoComplete="off"
          />
        </div>
        <div className="sm:w-64">
          <Select
            name="sort"
            label={t('api-clients.sort.label')}
            defaultValue={query.sort}
            options={CLIENT_SORTS.map((value) => ({
              value,
              label: t(`api-clients.sort.${value}`),
            }))}
          />
        </div>
        <Button type="submit" variant="primary">
          {t('api-clients.search.submit')}
        </Button>
      </form>
      {merchants.kind === 'ok' ? (
        <ClientsTable rows={sortClients(rows, query.sort)} searching={query.q !== null} />
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </AdminShell>
  );
}

import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { AccountsTable } from '../../../../src/payments/accounts-table.tsx';
import { OpenAccountButton } from '../../../../src/payments/open-account-button.tsx';
import {
  PAYMENT_KEYS,
  PAYMENTS_API,
  type PaymentAccountRow,
} from '../../../../src/payments/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payments.list.title') };
}

/** How merchants pay Drive (package 105, `billing.payment.view`): one account each, held first. */
export default async function PaymentAccountsPage({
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
  const title = t('payments.list.title');
  if (!keys.has(PAYMENT_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="payments" />
      </AdminShell>
    );
  }
  const held = (await searchParams)['show'] === 'held';
  const [result, names] = await Promise.all([
    serverGet<{ readonly accounts: readonly PaymentAccountRow[] }>(`${PAYMENTS_API}/accounts`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const accounts = result.kind === 'ok' ? result.body.accounts : [];
  const shown = held ? accounts.filter((row) => row.held) : accounts;
  const have = new Set(accounts.map((row) => row.merchantId));
  const merchants = keys.has('identity.merchant.view')
    ? [...names.merchants].filter(([id]) => !have.has(id)).map(([id, name]) => ({ id, name }))
    : null;
  return (
    <AdminShell session={session} activeId="payment-accounts" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-fg-muted">{t('payments.list.intro')}</p>
          </div>
          {keys.has(PAYMENT_KEYS.manage) && result.kind === 'ok' ? (
            <OpenAccountButton merchants={merchants} csrfToken={session.csrfToken} />
          ) : null}
        </div>
        {result.kind === 'ok' ? (
          <>
            <div className="mb-4">
              <Tabs
                label={t('payments.list.tabs')}
                activeId={held ? 'held' : 'all'}
                items={[
                  {
                    id: 'all',
                    href: '/billing/accounts',
                    label: t('payments.list.all', { count: accounts.length }),
                  },
                  {
                    id: 'held',
                    href: '/billing/accounts?show=held',
                    label: t('payments.list.held', {
                      count: accounts.filter((row) => row.held).length,
                    }),
                  },
                ]}
              />
            </div>
            <AccountsTable rows={shown} merchants={names.merchants} held={held} />
          </>
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
      </NoticeProvider>
    </AdminShell>
  );
}

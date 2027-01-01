import { BackLink, Banner, LoadError, Tabs } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ClientKeysTable } from '../../../../src/api-clients/client-keys-table.tsx';
import { IntegrationCard } from '../../../../src/api-clients/integration-card.tsx';
import { readApiSettings } from '../../../../src/api-clients/reads.ts';
import { StatusCard } from '../../../../src/api-clients/status-card.tsx';
import type { KeyProfile } from '../../../../src/api-clients/types.ts';
import { IssueKeyButton } from '../../../../src/merchants/issue-key-button.tsx';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { PERMISSION, UUID, type ApiKey, type Merchant } from '../../../../src/ops/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SubscriptionsTable } from '../../../../src/webhooks/subscriptions-table.tsx';
import { readSubscriptions } from '../../../../src/webhooks/subscriptions.ts';
import { WEBHOOK_PERMISSION } from '../../../../src/webhooks/types.ts';

const TABS = ['keys', 'webhooks', 'status', 'integration'] as const;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('api-clients.title') };
}

/** One API client: its keys and their access, webhook endpoints, status and integration notes. */
export default async function ApiClientPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly merchantId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { merchantId } = await params;
  if (!UUID.test(merchantId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(PERMISSION.merchantView)) {
    return (
      <AdminShell session={session} activeId="home" title={t('api-clients.title')}>
        <NoAccess scope="api-clients" />
      </AdminShell>
    );
  }
  const asked = (await searchParams)['tab'];
  const seesWebhooks = keys.has(WEBHOOK_PERMISSION.subscriptionView);
  const tabs = TABS.filter((id) => id !== 'webhooks' || seesWebhooks);
  const tab = tabs.find((id) => id === asked) ?? 'keys';

  const merchants = await serverGet<{ readonly items: readonly Merchant[] }>(
    'identity/admin/merchants',
  );
  if (merchants.kind === 'signed-out') redirect('/session-ended');
  const merchant =
    merchants.kind === 'ok'
      ? merchants.body.items.find((row) => row.merchantId === merchantId)
      : undefined;
  if (merchants.kind === 'ok' && merchant === undefined) notFound();

  const canManageKeys = keys.has(PERMISSION.apiKeyIssue);
  const loadError = (
    <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
  );
  let content = loadError;
  if (merchant !== undefined && tab === 'keys') {
    const [apiKeys, profiles, settings] = await Promise.all([
      serverGet<{ readonly items: readonly ApiKey[] }>(
        `identity/admin/merchants/${merchantId}/api-keys`,
      ),
      serverGet<{ readonly items: readonly KeyProfile[] }>(
        `merchant-api/admin/merchants/${merchantId}/keys`,
      ),
      readApiSettings(session.permissionKeys),
    ]);
    if (apiKeys.kind === 'signed-out') redirect('/session-ended');
    if (apiKeys.kind === 'ok') {
      content = (
        <div className="flex flex-col gap-3">
          {profiles.kind === 'ok' ? null : (
            <Banner tone="attention">{t('api-clients.access.load-error')}</Banner>
          )}
          {canManageKeys && merchant.state === 'active' ? (
            <div className="flex justify-end">
              <IssueKeyButton merchantId={merchantId} csrfToken={session.csrfToken} />
            </div>
          ) : null}
          {canManageKeys && merchant.state === 'suspended' ? (
            <Banner tone="attention">{t('merchants.keys.suspended')}</Banner>
          ) : null}
          <ClientKeysTable
            merchantId={merchantId}
            keys={apiKeys.body.items}
            profiles={profiles.kind === 'ok' ? profiles.body.items : null}
            maxRequestsPerMinute={settings.maxRequestsPerMinute}
            canManage={canManageKeys}
            csrfToken={session.csrfToken}
          />
        </div>
      );
    }
  } else if (merchant !== undefined && tab === 'webhooks') {
    const subscriptions = await readSubscriptions(merchantId);
    content =
      subscriptions === null ? (
        <LoadError message={t('webhooks.subscriptions.unavailable')} retryLabel={t('load.retry')} />
      ) : (
        <SubscriptionsTable subscriptions={subscriptions} />
      );
  } else if (merchant !== undefined && tab === 'status') {
    content = (
      <StatusCard
        merchant={merchant}
        canSuspend={keys.has(PERMISSION.merchantSuspend)}
        csrfToken={session.csrfToken}
      />
    );
  } else if (merchant !== undefined) {
    content = <IntegrationCard settings={await readApiSettings(session.permissionKeys)} />;
  }

  const title = merchant?.name ?? t('api-clients.title');
  return (
    <AdminShell session={session} activeId="api-clients" title={title}>
      <BackLink href="/api-clients" label={t('api-clients.title')} />
      <NoticeProvider>
        <h1 className="mb-4 mt-2 break-words text-2xl font-semibold">{title}</h1>
        <div className="mb-4">
          <Tabs
            label={t('api-clients.tabs.label')}
            activeId={tab}
            items={tabs.map((id) => ({
              id,
              label: t(`api-clients.tabs.${id}`),
              href: `/api-clients/${merchantId}?tab=${id}`,
            }))}
          />
        </div>
        {content}
      </NoticeProvider>
    </AdminShell>
  );
}

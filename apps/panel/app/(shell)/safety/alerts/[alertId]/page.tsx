import { BackLink, LoadError } from '@mondapac-drive/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../../src/ops/notice.tsx';
import { PERMISSION, UUID } from '../../../../../src/ops/types.ts';
import { AlertDetail } from '../../../../../src/safety/alert-detail.tsx';
import { isActive } from '../../../../../src/safety/model.ts';
import { SafetyPoll } from '../../../../../src/safety/safety-poll.tsx';
import { SAFETY_KEYS, type AdminAlertDetail } from '../../../../../src/safety/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { mapConfig } from '../../../../../src/server/map-config.ts';
import { baseMapFor } from '../../../../../src/server/map-data.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { shortId } from '../../../../../src/shared/short-id.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('safety.detail.page-title') };
}

/**
 * One alert with the courier's emergency contact and last shared position. The API's read needs
 * `safety.alert.respond`. Reads itself every 10 s until the alert is closed.
 */
export default async function SafetyAlertPage({
  params,
}: {
  readonly params: Promise<{ readonly alertId: string }>;
}) {
  const { alertId } = await params;
  if (!UUID.test(alertId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('safety.detail.page-title');
  if (!keys.has(SAFETY_KEYS.view) || !keys.has(SAFETY_KEYS.respond)) {
    return (
      <AdminShell session={session} activeId="safety" title={title}>
        <NoAccess scope="safety-detail" />
      </AdminShell>
    );
  }
  const [result, names] = await Promise.all([
    serverGet<AdminAlertDetail>(`safety/admin/alerts/${alertId}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const setup = mapConfig();
  const baseMap = baseMapFor(setup, host?.marketId);
  return (
    <AdminShell session={session} activeId="safety" title={title}>
      <NoticeProvider>
        <div className="mb-2">
          <BackLink href="/safety" label={t('safety.detail.back')} />
        </div>
        {result.kind === 'ok' ? (
          <>
            <AlertDetail
              alert={result.body}
              courierName={
                names.couriers.get(result.body.courierId) ?? shortId(result.body.courierId)
              }
              accountId={session.accountId}
              canRespond
              canSeeDeliveries={keys.has(PERMISSION.deliveryView)}
              csrfToken={session.csrfToken}
              map={baseMap === null ? null : { baseMap, zoom: 15 }}
            />
            {isActive(result.body.status) ? <SafetyPoll /> : null}
          </>
        ) : (
          <>
            <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
            <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
          </>
        )}
      </NoticeProvider>
    </AdminShell>
  );
}

import { BackLink, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { UUID } from '../../../../src/ops/types.ts';
import { PlaceDetail } from '../../../../src/places/place-detail.tsx';
import { PLACE_KEYS, type PlaceDetailBody } from '../../../../src/places/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('places.detail-title') };
}

export default async function PlacePage({
  params,
}: {
  readonly params: Promise<{ readonly placeId: string }>;
}) {
  const { placeId } = await params;
  if (!UUID.test(placeId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('places.detail-title');
  if (!keys.has(PLACE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="places" />
      </AdminShell>
    );
  }
  const [result, names] = await Promise.all([
    serverGet<PlaceDetailBody>(`places/admin/places/${placeId}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  const zone = await getTimeZone();
  return (
    <AdminShell session={session} activeId="places" title={title}>
      <NoticeProvider>
        <BackLink href="/places" label={t('places.back')} />
        {result.kind === 'ok' ? (
          <>
            <h1 className="mb-4 mt-2 break-words text-2xl font-semibold">{result.body.address}</h1>
            <PlaceDetail
              place={result.body}
              canManage={keys.has(PLACE_KEYS.manage)}
              csrfToken={session.csrfToken}
              zone={zone}
              courierNames={Object.fromEntries(names.couriers)}
            />
          </>
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
      </NoticeProvider>
    </AdminShell>
  );
}

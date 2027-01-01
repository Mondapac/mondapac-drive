import { LoadError } from '@mondapac-drive/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DISPATCH_PERMISSION } from '../../../src/deliveries/dispatch-job.ts';
import { readFleetSample } from '../../../src/couriers/roster-read.ts';
import { namesFor } from '../../../src/deliveries/names.ts';
import { readBoard } from '../../../src/dispatch-board/board-data.ts';
import { DispatchBoard } from '../../../src/dispatch-board/dispatch-board.tsx';
import { DelayStrip } from '../../../src/dispatch-board/rescue/delay-strip.tsx';
import { readDelays } from '../../../src/dispatch-board/rescue/read.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { PERMISSION } from '../../../src/ops/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { BoardAddressChecks } from '../../../src/places/board-checks.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { mapConfig } from '../../../src/server/map-config.ts';
import { baseMapFor } from '../../../src/server/map-data.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import type { SectionPage } from '../../../src/settings/types.ts';
import { requireSession } from '../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('dispatch-board.title') };
}

/**
 * The dispatch board (handoff 63): one screen to run the day. Needs the delivery list
 * (`delivery.delivery.view`) and dispatch's jobs (`dispatch.job.view`); assigning and
 * redispatching need `dispatch.job.assign`, cancelling `delivery.delivery.cancel`, and the map
 * `tracking.map.view`. The browser gets ids, statuses, times and rounded points only.
 */
export default async function DispatchBoardPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('dispatch-board.title');
  if (!keys.has(PERMISSION.deliveryView) || !keys.has(DISPATCH_PERMISSION.jobView)) {
    return (
      <AdminShell session={session} activeId="dispatch-board" title={title}>
        <NoAccess scope="dispatch-board" />
      </AdminShell>
    );
  }
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const map = mapConfig();
  const center = host === undefined ? undefined : map.centers[host.marketId];
  const [read, names, fleet, areaPage, delays] = await Promise.all([
    readBoard(),
    namesFor(keys),
    keys.has('fleet.courier.message') ? readFleetSample() : Promise.resolve(null),
    // The Market's areas for pausing one area; without the settings view key the board's rows do.
    keys.has('settings.market.view')
      ? serverGet<SectionPage>('settings/admin/sections/service-areas')
      : Promise.resolve(null),
    readDelays(),
  ]);
  // A note to the assigned courier goes out as a fleet message, which takes the fleet id.
  const fleetIds = Object.fromEntries(
    (fleet?.rows ?? []).map((courier) => [courier.accountId, courier.id]),
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="dispatch-board" title={title}>
      {read.kind !== 'ok' ? (
        <>
          <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        </>
      ) : (
        <NoticeProvider>
          <BoardAddressChecks rows={read.rows} keys={keys}>
            <DispatchBoard
              rows={read.rows}
              settings={read.settings}
              truncated={read.truncated}
              pauses={read.pauses}
              areas={
                areaPage?.kind === 'ok' ? areaPage.body.context.areas.map((area) => area.code) : []
              }
              readAt={new Date().toISOString()}
              map={
                keys.has(PERMISSION.mapView) && center !== undefined
                  ? { baseMap: baseMapFor(map, host?.marketId), center, zoom: map.zoom }
                  : null
              }
              courierNames={Object.fromEntries(names.couriers)}
              merchantNames={Object.fromEntries(names.merchants)}
              activeCouriers={names.activeCouriers}
              can={{
                assign: keys.has(DISPATCH_PERMISSION.jobAssign),
                cancel: keys.has(PERMISSION.deliveryCancel),
              }}
              fleetIds={fleetIds}
              csrfToken={session.csrfToken}
              delays={
                <DelayStrip
                  {...delays}
                  courierNames={Object.fromEntries(names.couriers)}
                  canAssign={keys.has(DISPATCH_PERMISSION.jobAssign)}
                  canOpenSettings={keys.has('settings.market.view')}
                  csrfToken={session.csrfToken}
                />
              }
            />
          </BoardAddressChecks>
        </NoticeProvider>
      )}
    </AdminShell>
  );
}

import { headers } from 'next/headers';
import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../src/deliveries/names.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { DayPicker } from '../../../src/planner/day-picker.tsx';
import { PLANNER_PERMISSION, planQuery } from '../../../src/planner/model.ts';
import { PlannerBoard } from '../../../src/planner/planner-board.tsx';
import { readPlannerDay } from '../../../src/planner/planner-data.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { mapConfig } from '../../../src/server/map-config.ts';
import { baseMapFor } from '../../../src/server/map-data.ts';
import { requireSession } from '../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('planner.title') };
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * The delivery planner (handoff 65): scheduled deliveries of one day by window, auto-planned or
 * moved by hand into routes. Reading needs `dispatch.route.view`, planning `dispatch.route.plan`.
 * The day opens on tomorrow in the Market's zone; `?date=YYYY-MM-DD&area=code` choose another.
 */
export default async function PlannerPage({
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
  const title = t('planner.title');
  if (!keys.has(PLANNER_PERMISSION.view)) {
    return (
      <AdminShell session={session} activeId="planner" title={title}>
        <NoAccess scope="planner" />
      </AdminShell>
    );
  }
  const raw = await searchParams;
  const { date, area } = planQuery(
    { date: first(raw['date']), area: first(raw['area']) },
    new Date(),
    panelConfig().timeZone,
  );
  const [read, names] = await Promise.all([readPlannerDay(date, area), namesFor(keys)]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  // The planner's points are the API's own (dispatch.route.view); the base map is the panel's.
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const mapSetup = mapConfig();
  const center = host === undefined ? undefined : mapSetup.centers[host.marketId];
  const baseMap = baseMapFor(mapSetup, host?.marketId);
  const plannerMap =
    center === undefined || baseMap === null ? null : { baseMap, center, zoom: mapSetup.zoom };
  return (
    <AdminShell session={session} activeId="planner" title={title}>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      {read.kind !== 'ok' ? (
        <LoadError message={t('planner.load-error')} retryLabel={t('load.retry')} />
      ) : (
        <NoticeProvider>
          <div className="flex flex-col gap-4">
            <DayPicker date={date} area={area} serviceAreas={read.body.serviceAreas} />
            <PlannerBoard
              day={read.body}
              area={area}
              courierNames={Object.fromEntries(names.couriers)}
              activeCouriers={names.activeCouriers}
              can={{ plan: keys.has(PLANNER_PERMISSION.plan) }}
              csrfToken={session.csrfToken}
              map={plannerMap}
            />
          </div>
        </NoticeProvider>
      )}
    </AdminShell>
  );
}

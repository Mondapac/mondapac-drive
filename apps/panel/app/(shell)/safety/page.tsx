import { Banner, LoadError, Select, Tabs, Button } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../src/deliveries/names.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { PERMISSION } from '../../../src/ops/types.ts';
import { CreateZoneButton } from '../../../src/safety/actions.tsx';
import { AlertsTable } from '../../../src/safety/alerts-table.tsx';
import {
  ALERT_FILTERS,
  REPORT_FILTERS,
  TABS,
  ZONE_FILTERS,
  choiceOf,
  localMinute,
} from '../../../src/safety/model.ts';
import { ReportsList } from '../../../src/safety/reports-list.tsx';
import { SafetyPoll } from '../../../src/safety/safety-poll.tsx';
import {
  ALERT_KINDS,
  SAFETY_KEYS,
  type AdminAlert,
  type AdminReport,
  type SafetySummary,
  type SafetyZone,
} from '../../../src/safety/types.ts';
import { ZonesTable } from '../../../src/safety/zones-table.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet, type ServerGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import type { SectionPage } from '../../../src/settings/types.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('safety.title') };
}

type Items<T> = ServerGet<{ readonly items: readonly T[] }>;

/**
 * Courier safety (package 91, `safety.alert.view`): alerts, couriers' safety reports and unsafe zones.
 * Responding needs `safety.alert.respond`, zones `safety.zone.manage`; the API checks every call again.
 * The active alert list reads itself every 10 s, so a new emergency appears without a reload.
 */
export default async function SafetyPage({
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
  const title = t('safety.title');
  if (!keys.has(SAFETY_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="safety" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const tab = choiceOf(query['tab'], TABS);
  const alertFilter = choiceOf(query['status'], ALERT_FILTERS);
  const kind = choiceOf(query['kind'], ['', ...ALERT_KINDS] as const);
  const reportFilter = choiceOf(query['reports'], REPORT_FILTERS);
  const zoneFilter = choiceOf(query['zones'], ZONE_FILTERS);
  const canRespond = keys.has(SAFETY_KEYS.respond);
  const canZones = keys.has(SAFETY_KEYS.zones);
  const failed = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;

  const [summary, names, alerts, reports, zones, areas] = await Promise.all([
    serverGet<SafetySummary>('safety/admin/summary'),
    tab === 'zones' ? Promise.resolve(null) : namesFor(keys),
    tab === 'alerts'
      ? (serverGet(
          `safety/admin/alerts?status=${alertFilter}${kind === '' ? '' : `&kind=${kind}`}`,
        ) as Promise<Items<AdminAlert>>)
      : Promise.resolve(null),
    tab === 'reports'
      ? (serverGet(`safety/admin/reports?status=${reportFilter}`) as Promise<Items<AdminReport>>)
      : Promise.resolve(null),
    tab === 'zones'
      ? (serverGet(`safety/admin/zones?active=${zoneFilter === 'active'}`) as Promise<
          Items<SafetyZone>
        >)
      : Promise.resolve(null),
    tab === 'zones' && canZones && keys.has('settings.market.view')
      ? serverGet<SectionPage>('settings/admin/sections/service-areas')
      : Promise.resolve(null),
  ]);
  if ([summary, alerts, reports, zones].some((read) => read?.kind === 'signed-out')) {
    redirect('/session-ended');
  }
  const counts = summary.kind === 'ok' ? summary.body : null;
  const tabCount = {
    alerts: counts?.openAlerts,
    reports: counts?.newReports,
    zones: counts?.activeZones,
  };
  const couriers = names?.couriers ?? new Map<string, string>();
  const canSeeDeliveries = keys.has(PERMISSION.deliveryView);
  const zone = await getTimeZone();

  return (
    <AdminShell session={session} activeId="safety" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-fg-muted">{t('safety.intro')}</p>
          </div>
          {tab === 'zones' && canZones ? (
            <CreateZoneButton
              areas={areas?.kind === 'ok' ? areas.body.context.areas.map((area) => area.code) : []}
              now={localMinute(new Date(), zone)}
              timeZone={zone}
              csrfToken={session.csrfToken}
            />
          ) : null}
        </div>
        {counts !== null && counts.openEmergencies > 0 ? (
          <div className="mb-4">
            <Banner
              tone="critical"
              title={t('safety.emergencies', { count: counts.openEmergencies })}
            >
              <a
                className="inline-flex min-h-12 items-center font-medium underline"
                href="/safety?kind=emergency"
              >
                {t('safety.show-emergencies')}
              </a>
            </Banner>
          </div>
        ) : null}
        <div className="mb-4">
          <Tabs
            label={t('safety.tabs.label')}
            activeId={tab}
            items={TABS.map((id) => {
              const count = tabCount[id];
              const label = t(`safety.tabs.${id}`);
              return {
                id,
                href: id === 'alerts' ? '/safety' : `/safety?tab=${id}`,
                label: count === undefined ? label : t('safety.tabs.with-count', { label, count }),
              };
            })}
          />
        </div>

        {tab === 'alerts' ? (
          <div className="flex flex-col gap-4">
            <Tabs
              label={t('safety.alerts.filter')}
              activeId={alertFilter}
              items={ALERT_FILTERS.map((id) => ({
                id,
                href: `/safety?status=${id}${kind === '' ? '' : `&kind=${kind}`}`,
                label: t(`safety.alerts.${id}`),
              }))}
            />
            <form method="get" action="/safety" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="status" value={alertFilter} />
              <div className="w-64 max-w-full">
                <Select
                  key={kind}
                  label={t('safety.label.kind')}
                  name="kind"
                  defaultValue={kind}
                  options={[
                    { value: '', label: t('safety.alerts.every-kind') },
                    ...ALERT_KINDS.map((id) => ({ value: id, label: t(`safety.kind.${id}`) })),
                  ]}
                />
              </div>
              <Button type="submit" variant="secondary">
                {t('safety.alerts.apply')}
              </Button>
            </form>
            {alertFilter === 'shadow' ? (
              <p className="text-sm text-fg-muted">{t('safety.alerts.shadow-about')}</p>
            ) : null}
            {alerts?.kind === 'ok' ? (
              <AlertsTable
                alerts={alerts.body.items}
                couriers={couriers}
                emptyTitle={t(`safety.alerts.empty.${alertFilter}`)}
                emptyBody={t(`safety.alerts.empty.${alertFilter}-body`)}
                canOpen={canRespond}
                canSeeDeliveries={canSeeDeliveries}
              />
            ) : (
              failed
            )}
            {alertFilter === 'active' ? <SafetyPoll /> : null}
          </div>
        ) : null}

        {tab === 'reports' ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">{t('safety.reports.about')}</p>
            <Tabs
              label={t('safety.reports.filter')}
              activeId={reportFilter}
              items={REPORT_FILTERS.map((id) => ({
                id,
                href: `/safety?tab=reports&reports=${id}`,
                label: t(`safety.report-status.${id}`),
              }))}
            />
            {reports?.kind === 'ok' ? (
              <ReportsList
                reports={reports.body.items}
                couriers={couriers}
                accountId={session.accountId}
                canRespond={canRespond}
                canSeeDeliveries={canSeeDeliveries}
                csrfToken={session.csrfToken}
                emptyTitle={t('safety.reports.empty')}
                emptyBody={t('safety.reports.empty-body')}
              />
            ) : (
              failed
            )}
          </div>
        ) : null}

        {tab === 'zones' ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">{t('safety.zones.about')}</p>
            <Tabs
              label={t('safety.zones.filter')}
              activeId={zoneFilter}
              items={ZONE_FILTERS.map((id) => ({
                id,
                href: `/safety?tab=zones&zones=${id}`,
                label: t(`safety.zones.${id}`),
              }))}
            />
            {zones?.kind === 'ok' ? (
              <ZonesTable
                zones={zones.body.items}
                ended={zoneFilter === 'ended'}
                accountId={session.accountId}
                canManage={canZones}
                csrfToken={session.csrfToken}
              />
            ) : (
              failed
            )}
          </div>
        ) : null}
      </NoticeProvider>
    </AdminShell>
  );
}

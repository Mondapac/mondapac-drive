import { LinkButton, LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../src/deliveries/names.ts';
import { IncidentsTable } from '../../../src/incidents/incidents-table.tsx';
import { ReportIncidentButton } from '../../../src/incidents/report-dialog.tsx';
import {
  INCIDENT_KEYS,
  INCIDENT_TABS,
  INCIDENT_TYPES,
  queryOfTab,
  type IncidentList,
  type IncidentType,
} from '../../../src/incidents/types.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { UUID } from '../../../src/ops/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import type { SectionPage } from '../../../src/settings/types.ts';

const PAGE_SIZE = 50;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incidents.title') };
}

/** The types switched on in Settings > Incidents; all when the session cannot read settings. */
async function enabledTypes(keys: ReadonlySet<string>): Promise<readonly IncidentType[]> {
  if (!keys.has('settings.market.view')) return INCIDENT_TYPES;
  const page = await serverGet<SectionPage>('settings/admin/sections/incidents');
  if (page.kind !== 'ok') return INCIDENT_TYPES;
  return INCIDENT_TYPES.filter(
    (type) =>
      page.body.leaves.find((leaf) => leaf.path === `incidents.types.${type}.enabled`)?.value !==
      false,
  );
}

/**
 * The incident and claims centre (package 92, `incidents.incident.view`): incidents by status
 * with the overdue ones apart, who owns each and when it is due. "Report incident" logs one from
 * a call or email (`incidents.incident.manage`); `?delivery=<id>` opens it for that delivery.
 */
export default async function IncidentsPage({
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
  const title = t('incidents.title');
  if (!keys.has(INCIDENT_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="incidents" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const rawTab = typeof query['tab'] === 'string' ? query['tab'] : 'open';
  const tab = INCIDENT_TABS.find((entry) => entry === rawTab) ?? 'open';
  const rawPage = typeof query['page'] === 'string' ? Number(query['page']) : 1;
  const page = Math.min(1000, Math.max(1, Math.floor(rawPage) || 1));
  const mine = query['owner'] === 'me';
  const filters = [
    queryOfTab(tab),
    mine ? 'owner=me' : '',
    `page=${page}`,
    `pageSize=${PAGE_SIZE}`,
  ].filter((part) => part !== '');
  const [result, names, types] = await Promise.all([
    serverGet<IncidentList>(`incidents/admin/incidents?${filters.join('&')}`),
    namesFor(keys),
    keys.has(INCIDENT_KEYS.manage) ? enabledTypes(keys) : Promise.resolve([]),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const delivery =
    typeof query['delivery'] === 'string' && UUID.test(query['delivery'])
      ? query['delivery']
      : undefined;
  const href = (to: string, extra: Record<string, string> = {}, onlyMine = mine) => {
    const params = new URLSearchParams({
      ...(to === 'open' ? {} : { tab: to }),
      ...(onlyMine ? { owner: 'me' } : {}),
      ...extra,
    });
    const text = params.toString();
    return text === '' ? '/incidents' : `/incidents?${text}`;
  };
  const list = result.kind === 'ok' ? result.body : null;
  const pages = list === null ? 1 : Math.max(1, Math.ceil(list.total / list.pageSize));
  return (
    <AdminShell session={session} activeId="incidents" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-fg-muted">{t('incidents.intro')}</p>
            {list === null ? null : (
              <p className="text-sm text-fg-muted">
                {t('incidents.counts', { open: list.open, overdue: list.overdue })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {keys.has(INCIDENT_KEYS.report) ? (
              <LinkButton variant="secondary" href="/incidents/report">
                {t('incidents.report.link')}
              </LinkButton>
            ) : null}
            <LinkButton variant="secondary" href={href(tab, {}, !mine)}>
              {mine ? t('incidents.everyone') : t('incidents.mine')}
            </LinkButton>
            {keys.has(INCIDENT_KEYS.manage) ? (
              <ReportIncidentButton
                types={types}
                csrfToken={session.csrfToken}
                {...(delivery === undefined ? {} : { initialDeliveryId: delivery })}
              />
            ) : null}
          </div>
        </div>
        {list !== null ? (
          <>
            <div className="mb-4">
              <Tabs
                label={t('incidents.tabs.label')}
                activeId={tab}
                items={[...INCIDENT_TABS].map((id) => ({
                  id,
                  href: href(id),
                  label:
                    id === 'overdue'
                      ? t('incidents.tabs.with-count', {
                          label: t('incidents.tabs.overdue'),
                          count: list.overdue,
                        })
                      : t(`incidents.tabs.${id}`),
                }))}
              />
            </div>
            <IncidentsTable
              rows={list.incidents}
              couriers={names.couriers}
              me={session.accountId}
              emptyBody={t('incidents.empty.body')}
            />
            {pages > 1 ? (
              <nav className="mt-4 flex items-center gap-4" aria-label={t('incidents.pages')}>
                {page > 1 ? (
                  <a className="text-link underline" href={href(tab, { page: String(page - 1) })}>
                    {t('incidents.previous')}
                  </a>
                ) : null}
                <span className="text-sm text-fg-muted">
                  {t('incidents.page-of', { page, pages })}
                </span>
                {page < pages ? (
                  <a className="text-link underline" href={href(tab, { page: String(page + 1) })}>
                    {t('incidents.next')}
                  </a>
                ) : null}
              </nav>
            ) : null}
          </>
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
      </NoticeProvider>
    </AdminShell>
  );
}

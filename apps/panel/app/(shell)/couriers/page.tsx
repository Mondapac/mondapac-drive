import { Button, LoadError, Select, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CouriersTable } from '../../../src/couriers/couriers-table.tsx';
import { InviteBulkButton } from '../../../src/couriers/invite-bulk-button.tsx';
import {
  ALL_STATUSES,
  isRosterTab,
  rosterQuery,
  tabCounts,
  type RosterTab,
} from '../../../src/couriers/presence.ts';
import { readFleetSample, readPingAges } from '../../../src/couriers/roster-read.ts';
import { rosterRows } from '../../../src/couriers/roster-rows.ts';
import { RosterTable } from '../../../src/couriers/roster-table.tsx';
import { COURIER_KEYS } from '../../../src/couriers/types.ts';
import { namesFor } from '../../../src/deliveries/names.ts';
import { ExpiringTable } from '../../../src/fleet/expiring-table.tsx';
import { fleetIdsByAccount } from '../../../src/fleet/fleet-ids.ts';
import type { CourierListPage, CourierStatus, ExpiringDocument } from '../../../src/fleet/types.ts';
import { EXPIRY_WINDOW_DAYS } from '../../../src/ops/home-counts.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { UUID, type CourierPage } from '../../../src/ops/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

const PAGE = 50;
const AREA = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('couriers.title') };
}

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/**
 * The courier roster: who is online, busy, idle or offline by service area, the applicants and
 * documents to review, every courier, and the accounts and invitations (the identity list).
 * Reads need `fleet.courier.view`; the account list needs `identity.courier-account.view`.
 */
export default async function CouriersPage({
  searchParams,
}: {
  readonly searchParams: Promise<Params>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('couriers.title');
  const hasFleet = keys.has(COURIER_KEYS.view);
  const hasAccounts = keys.has(COURIER_KEYS.accountView);
  const activeId = 'couriers';
  if (!hasFleet && !hasAccounts) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="couriers" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const asked = one(query['tab']);
  let tab: RosterTab = hasFleet ? 'online' : 'accounts';
  if (isRosterTab(asked) && (asked === 'accounts' ? hasAccounts : hasFleet)) tab = asked;
  const rawArea = one(query['area']);
  const area = hasFleet && rawArea !== null && AREA.test(rawArea) ? rawArea : null;
  const rawStatus = one(query['status']);
  const status =
    tab === 'all' && (ALL_STATUSES as readonly string[]).includes(rawStatus ?? '')
      ? (rawStatus as CourierStatus)
      : null;
  const rawAfter = one(query['after']);
  const after = rawAfter !== null && UUID.test(rawAfter) ? rawAfter.toLowerCase() : null;

  const nowMs = Date.now();
  const hrefOf = (to: RosterTab, extra: Record<string, string | null> = {}): string => {
    const params = new URLSearchParams();
    if (to !== (hasFleet ? 'online' : 'accounts')) params.set('tab', to);
    if (area !== null && to !== 'accounts') params.set('area', area);
    for (const [key, value] of Object.entries(extra)) if (value !== null) params.set(key, value);
    const text = params.toString();
    return text === '' ? '/couriers' : `/couriers?${text}`;
  };

  const tabIds: readonly RosterTab[] = [
    ...(hasFleet
      ? (['online', 'busy', 'idle', 'offline', 'applicants', 'documents', 'all'] as const)
      : []),
    ...(hasAccounts ? (['accounts'] as const) : []),
  ];

  // The sample feeds the tab counts, the area filter and the documents tab.
  const sample = hasFleet ? await readFleetSample() : null;
  const counts = sample === null ? null : tabCounts(sample.rows, sample.complete);
  const areas = [
    ...new Set([
      ...(sample?.rows ?? []).map((row) => row.serviceAreaCode),
      ...(area ? [area] : []),
    ]),
  ].sort();

  let body;
  let next: string | null = null;
  if (tab === 'accounts') {
    const [result, fleetIds] = await Promise.all([
      serverGet<CourierPage>(`identity/admin/couriers${after === null ? '' : `?after=${after}`}`),
      fleetIdsByAccount(keys),
    ]);
    if (result.kind === 'signed-out') redirect('/session-ended');
    body =
      result.kind === 'ok' ? (
        <CouriersTable
          page={result.body}
          after={after}
          csrfToken={session.csrfToken}
          canDisable={keys.has(COURIER_KEYS.accountDisable)}
          fleetIds={fleetIds}
          keys={keys}
        />
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      );
    next = result.kind === 'ok' ? result.body.next : null;
  } else {
    const documents = tab === 'documents';
    const fleetQuery = rosterQuery(tab, area, status);
    fleetQuery.set('limit', String(PAGE));
    if (after !== null) fleetQuery.set('after', after);
    const expiring = new URLSearchParams({ limit: String(PAGE) });
    expiring.set('before', new Date(nowMs + EXPIRY_WINDOW_DAYS * 86_400_000).toISOString());
    const [result, names, pings, expiringResult] = await Promise.all([
      documents
        ? Promise.resolve(null)
        : serverGet<CourierListPage>(`fleet/admin/couriers?${fleetQuery.toString()}`),
      namesFor(keys),
      readPingAges(keys, nowMs),
      documents
        ? serverGet<{ readonly items: readonly ExpiringDocument[] }>(
            `fleet/admin/documents/expiring?${expiring.toString()}`,
          )
        : Promise.resolve(null),
    ]);
    if (result?.kind === 'signed-out' || expiringResult?.kind === 'signed-out') {
      redirect('/session-ended');
    }
    const label = (id: string) => t('fleet.courier-ref', { id });
    const can = {
      message: keys.has(COURIER_KEYS.message),
      forceOffline: keys.has(COURIER_KEYS.decide),
    };
    if (documents) {
      const waiting = (sample?.rows ?? []).filter(
        (row) => row.documentsToReview > 0 && (area === null || row.serviceAreaCode === area),
      );
      body = (
        <div className="flex flex-col gap-6">
          {sample?.ok === false ? (
            <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
          ) : (
            <section aria-labelledby="waiting-title" className="flex flex-col gap-3">
              <h2 id="waiting-title" className="text-lg font-semibold">
                {t('roster.documents.waiting')}
              </h2>
              <RosterTable
                rows={rosterRows(waiting, names.couriers, pings, nowMs, label)}
                csrfToken={session.csrfToken}
                can={can}
                showPing={pings !== null}
                emptyBody={t('roster.empty.documents')}
              />
            </section>
          )}
          <section aria-labelledby="expiring-title" className="flex flex-col gap-3">
            <h2 id="expiring-title" className="text-lg font-semibold">
              {t('roster.documents.expiring')}
            </h2>
            {expiringResult?.kind === 'ok' ? (
              <ExpiringTable
                documents={expiringResult.body.items}
                couriers={names.couriers}
                firstPage
                now={new Date(nowMs)}
              />
            ) : (
              <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
            )}
          </section>
        </div>
      );
    } else if (result?.kind === 'ok') {
      next = result.body.next;
      body = (
        <RosterTable
          rows={rosterRows(result.body.items, names.couriers, pings, nowMs, label)}
          csrfToken={session.csrfToken}
          can={can}
          showPing={pings !== null}
          emptyBody={after === null ? t(`roster.empty.${tab}`) : t('roster.empty.page')}
        />
      );
    } else {
      body = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
    }
  }
  const cursor = next !== null && UUID.test(next) ? next : null;
  const extra = { status };

  return (
    <AdminShell session={session} activeId={activeId} title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-fg-muted">{t('roster.intro')}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {hasFleet ? (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href="/couriers/shifts"
              >
                {t('roster.shift-plans')}
              </a>
            ) : null}
            {keys.has(COURIER_KEYS.accountInvite) ? (
              <InviteBulkButton csrfToken={session.csrfToken} />
            ) : null}
          </div>
        </div>
        <div className="mb-4">
          <Tabs
            label={t('roster.tabs-label')}
            activeId={tab}
            items={tabIds.map((id) => {
              const count = counts?.[id];
              const label = t(`roster.tab.${id}`);
              return {
                id,
                href: hrefOf(id),
                label: count === undefined ? label : t('roster.tab-count', { label, count }),
              };
            })}
          />
        </div>
        {tab === 'accounts' || areas.length === 0 ? null : (
          <form method="get" action="/couriers" className="mb-4 flex flex-wrap items-end gap-3">
            {tab === (hasFleet ? 'online' : 'accounts') ? null : (
              <input type="hidden" name="tab" value={tab} />
            )}
            {status === null ? null : <input type="hidden" name="status" value={status} />}
            <div className="min-w-48">
              <Select
                name="area"
                label={t('roster.filter.area')}
                placeholder={t('roster.filter.all-areas')}
                defaultValue={area ?? ''}
                options={areas.map((code) => ({ value: code, label: code }))}
              />
            </div>
            <Button type="submit" variant="secondary">
              {t('roster.filter.apply')}
            </Button>
          </form>
        )}
        {body}
        {tab === 'documents' ? null : (
          <p className="mt-4 flex gap-4">
            {after === null ? null : (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={hrefOf(tab, extra)}
              >
                {t('fleet.first-page')}
              </a>
            )}
            {cursor === null ? null : (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={hrefOf(tab, { ...extra, after: cursor })}
              >
                {t('couriers.next-page')}
              </a>
            )}
          </p>
        )}
      </NoticeProvider>
    </AdminShell>
  );
}

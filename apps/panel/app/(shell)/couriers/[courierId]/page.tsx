import { Badge, BackLink, EmptyState, LoadError, Tabs } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { HoldToggle } from '../../../../src/couriers/hold-toggle.tsx';
import { RowTagBadge } from '../../../../src/couriers/row-tag-badge.tsx';
import {
  CourierWeek,
  ForceOfflineButton,
  MessageButton,
  MessagesList,
  NowAndDetails,
  PerformanceView,
} from '../../../../src/couriers/profile-parts.tsx';
import { tagOf } from '../../../../src/couriers/presence.ts';
import {
  COURIER_KEYS,
  type CourierMessageList,
  type CourierPerformance,
  type ShiftPlanWeek,
} from '../../../../src/couriers/types.ts';
import { DISPATCH_PERMISSION } from '../../../../src/deliveries/dispatch-job.ts';
import type { BoardAnswer } from '../../../../src/dispatch-board/model.ts';
import { DeliveriesTable } from '../../../../src/deliveries/deliveries-table.tsx';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { CourierView, StandingActions } from '../../../../src/fleet/courier-view.tsx';
import { FLEET_PERMISSION, type FleetCourier } from '../../../../src/fleet/types.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { UUID } from '../../../../src/ops/types.ts';
import type { DeliveryRowPage } from '../../../../src/deliveries/types.ts';
import { deliveryZone } from '../../../../src/deliveries/zone.ts';
import { BalanceView } from '../../../../src/payouts/balance-view.tsx';
import { LinesTable } from '../../../../src/payouts/lines-table.tsx';
import {
  LINE_STATUSES,
  type CourierBalance,
  type LinePage,
} from '../../../../src/payouts/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { shortId } from '../../../../src/shared/short-id.ts';

const TABS = [
  'overview',
  'deliveries',
  'documents',
  'vehicles',
  'payouts',
  'messages',
  'shifts',
] as const;
type ProfileTab = (typeof TABS)[number];

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('courier-profile.title') };
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/**
 * One courier on one page: identity name, fleet profile, performance, deliveries, documents,
 * vehicles, payouts, messages and the week's shifts. Each tab shows only with the key its data
 * needs; the API checks every read again. `courierId` is the fleet courier id.
 */
export default async function CourierProfilePage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly courierId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { courierId: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const courierId = rawId.toLowerCase();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(COURIER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={t('courier-profile.title')}>
        <NoAccess scope="courier-profile" />
      </AdminShell>
    );
  }
  const activeId = 'couriers';
  const query = await searchParams;
  const canDeliveries = keys.has(COURIER_KEYS.deliveryView);
  const canPayouts = keys.has(COURIER_KEYS.ledgerView);
  // Message text is free text: only those who may send messages read them (Hassan L2 on 66).
  const canMessages = keys.has(COURIER_KEYS.message);
  const available = TABS.filter(
    (id) =>
      (id !== 'deliveries' || canDeliveries) &&
      (id !== 'payouts' || canPayouts) &&
      (id !== 'messages' || canMessages),
  );
  const asked = one(query['tab']);
  const tab: ProfileTab = available.find((id) => id === asked) ?? 'overview';
  const days = one(query['days']) === '30' ? 30 : 7;
  const rawBefore = one(query['before']);
  const before = rawBefore !== null && UUID.test(rawBefore) ? rawBefore.toLowerCase() : null;

  const [courierResult, names] = await Promise.all([
    serverGet<FleetCourier>(`fleet/admin/couriers/${courierId}`),
    namesFor(keys),
  ]);
  if (courierResult.kind === 'signed-out') redirect('/session-ended');
  if (courierResult.kind === 'not-found') notFound();
  if (courierResult.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId={activeId} title={t('courier-profile.title')}>
        <BackLink href="/couriers" label={t('courier-profile.back')} />
        <div className="mt-2">
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        </div>
      </AdminShell>
    );
  }
  const courier = courierResult.body;
  // Whether automatic dispatch is kept off this courier: read from the dispatch board, which lists
  // the held couriers (no other source). Without the board the toggle is left out, not guessed.
  const canHold = keys.has(DISPATCH_PERMISSION.jobAssign) && keys.has(DISPATCH_PERMISSION.jobView);
  const board = canHold ? await serverGet<BoardAnswer>('dispatch/admin/board') : null;
  if (board?.kind === 'signed-out') redirect('/session-ended');
  const held =
    board?.kind === 'ok'
      ? (board.body.heldCouriers ?? []).some((item) => item.courierId === courier.accountId)
      : null;
  const name =
    names.couriers.get(courier.accountId) ?? t('fleet.courier.title', { id: shortId(courierId) });
  const href = (id: ProfileTab, extra = '') =>
    id === 'overview' && extra === ''
      ? `/couriers/${courierId}`
      : `/couriers/${courierId}?tab=${id}${extra}`;
  const can = {
    decide: keys.has(FLEET_PERMISSION.courierDecide),
    review: keys.has(FLEET_PERMISSION.documentReview),
    manageVehicles: keys.has(FLEET_PERMISSION.vehicleManage),
  };
  const csrfToken = session.csrfToken;
  const failed = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;

  let body;
  switch (tab) {
    case 'overview': {
      const result = await serverGet<CourierPerformance>(
        `fleet/admin/couriers/${courierId}/performance?days=${days}`,
      );
      if (result.kind === 'signed-out') redirect('/session-ended');
      body = (
        <div className="flex flex-col gap-6">
          {result.kind === 'ok' ? (
            <PerformanceView performance={result.body} courierId={courierId} />
          ) : (
            failed
          )}
          <NowAndDetails courier={courier} canViewDeliveries={canDeliveries} />
        </div>
      );
      break;
    }
    case 'deliveries': {
      const query = new URLSearchParams({ courierId: courier.accountId, limit: '50' });
      if (before !== null) query.set('before', before);
      const [result, zone] = await Promise.all([
        serverGet<DeliveryRowPage>(`delivery/admin/deliveries?${query.toString()}`),
        deliveryZone(),
      ]);
      if (result.kind === 'signed-out') redirect('/session-ended');
      const next = result.kind === 'ok' ? result.body.next : null;
      body =
        result.kind === 'ok' ? (
          <div className="flex flex-col gap-3">
            <DeliveriesTable items={result.body.items} couriers={names.couriers} zone={zone} />
            {next !== null && UUID.test(next) ? (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={href('deliveries', `&before=${next}`)}
              >
                {t('courier-profile.older')}
              </a>
            ) : null}
          </div>
        ) : (
          failed
        );
      break;
    }
    case 'documents':
    case 'vehicles':
      body = <CourierView courier={courier} can={can} csrfToken={csrfToken} show={[tab]} />;
      break;
    case 'payouts': {
      const lineQuery = new URLSearchParams({
        courierId: courier.accountId,
        status: LINE_STATUSES.join(','),
        limit: '20',
      });
      const [balance, lines] = await Promise.all([
        serverGet<CourierBalance>(`payouts/admin/couriers/${courier.accountId}/balance?limit=20`),
        serverGet<LinePage>(`payouts/admin/lines?${lineQuery.toString()}`),
      ]);
      if (balance.kind === 'signed-out' || lines.kind === 'signed-out') {
        redirect('/session-ended');
      }
      body = (
        <div className="flex flex-col gap-4">
          {balance.kind === 'ok' ? <BalanceView found={balance.body} /> : failed}
          <h2 className="text-lg font-semibold">{t('courier-profile.payouts.lines')}</h2>
          {lines.kind === 'ok' ? (
            <LinesTable
              lines={lines.body.lines}
              couriers={names.couriers}
              canSettle={keys.has(COURIER_KEYS.lineSettle)}
              csrfToken={csrfToken}
            />
          ) : (
            failed
          )}
          <p>
            <a
              className="inline-flex min-h-12 items-center font-medium text-link underline"
              href={`/payouts/couriers/${courier.accountId}`}
            >
              {t('courier-profile.payouts.full')}
            </a>
          </p>
        </div>
      );
      break;
    }
    case 'messages': {
      const result = await serverGet<CourierMessageList>(
        `fleet/admin/couriers/${courierId}/messages`,
      );
      if (result.kind === 'signed-out') redirect('/session-ended');
      body = (
        <div className="flex flex-col gap-4">
          {result.kind === 'ok' ? <MessagesList list={result.body} /> : failed}
        </div>
      );
      break;
    }
    case 'shifts': {
      if (courier.employmentType !== 'employee') {
        body = (
          <EmptyState
            icon="clock"
            title={t('courier-profile.shifts.gig-title')}
            body={t('courier-profile.shifts.gig-body')}
          />
        );
        break;
      }
      const result = await serverGet<ShiftPlanWeek>('fleet/admin/shift-plans');
      if (result.kind === 'signed-out') redirect('/session-ended');
      body =
        result.kind === 'ok' ? (
          <div className="flex flex-col gap-3">
            <CourierWeek plan={result.body} courierId={courierId} accountId={courier.accountId} />
            <p>
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={`/couriers/shifts?week=${result.body.week}`}
              >
                {t('courier-profile.shifts.open-plan')}
              </a>
            </p>
          </div>
        ) : (
          failed
        );
      break;
    }
  }

  const vehicles = courier.vehicles
    .filter((vehicle) => vehicle.active)
    .map((vehicle) => {
      const type = t.has(`fleet.vehicle-type.${vehicle.type}`)
        ? t(`fleet.vehicle-type.${vehicle.type}`)
        : vehicle.type;
      return vehicle.plate === null ? type : `${type} ${vehicle.plate}`;
    });
  const live = courier.status === 'active';
  return (
    <AdminShell session={session} activeId={activeId} title={name}>
      <BackLink href="/couriers" label={t('courier-profile.back')} />
      <NoticeProvider>
        <div className="mb-4 mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-3 break-words text-2xl font-semibold">
              {name}
              <RowTagBadge tag={tagOf(courier)} />
            </h1>
            <p className="text-fg-muted">
              {[
                t(`fleet.employment.${courier.employmentType}`),
                vehicles.length === 0 ? t('courier-profile.no-vehicle') : vehicles.join(', '),
                courier.serviceAreaCode,
              ].join(', ')}
              {courier.coldChainCapable ? (
                <>
                  {' '}
                  <Badge tone="info">{t('fleet.cold-chain')}</Badge>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            {live && keys.has(COURIER_KEYS.message) ? (
              <MessageButton courierId={courierId} csrfToken={csrfToken} />
            ) : null}
            {live && can.decide && courier.shift !== 'offline' ? (
              <ForceOfflineButton courierId={courierId} csrfToken={csrfToken} />
            ) : null}
            {can.decide && courier.status !== 'offboarded' ? (
              <StandingActions courier={courier} csrfToken={csrfToken} />
            ) : null}
          </div>
        </div>
        {held === null || (courier.status !== 'active' && !held) ? null : (
          <HoldToggle
            key={String(held)}
            courierId={courier.accountId}
            held={held}
            csrfToken={csrfToken}
          />
        )}
        <div className="mb-4">
          <Tabs
            label={t('courier-profile.tabs-label')}
            activeId={tab}
            items={available.map((id) => ({
              id,
              href: href(id),
              label: t(`courier-profile.tab.${id}`),
            }))}
          />
        </div>
        {body}
      </NoticeProvider>
    </AdminShell>
  );
}

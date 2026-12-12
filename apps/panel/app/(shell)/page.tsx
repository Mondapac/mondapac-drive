import {
  DashboardCard,
  LoadError,
  StatCard,
  StatGrid,
  formatCount,
  type BarListItem,
  type ChartPoint,
  type DonutSegment,
  type KpiCardProps,
  visibleNavItems,
} from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  BookingsChart,
  KpiStrip,
  LiveDonut,
  OnTimeChart,
  RankedBars,
} from '../../src/dashboard/dashboard-charts.tsx';
import { loadOnlineCouriers, loadOverview } from '../../src/dashboard/load.ts';
import {
  LIVE_STATUSES,
  RANGES,
  changeOf,
  rangeOf,
  type Figures,
  type GroupRow,
  type Overview,
} from '../../src/dashboard/overview.ts';
import { adminNav } from '../../src/nav.ts';
import { cardHref, countReadsFor } from '../../src/ops/home-counts.ts';
import { AdminShell } from '../../src/server/admin-shell.tsx';
import { requireSession } from '../../src/server/session.ts';
import { inboxCounts } from '../../src/shell/inbox-counts.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('home.title') };
}

type T = Awaited<ReturnType<typeof getTranslations>>;

const minor = (currency: string, locale: string) => {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return (value: number) => format.format(value / 10 ** digits);
};

/** The KPI cards of the range, each against the period before. */
function kpiCards(overview: Overview, t: T, locale: string): KpiCardProps[] {
  const { current, previous } = overview;
  const count = (value: number) => formatCount(value, false, locale);
  const money = minor(overview.currency, locale);
  const scope = t(`dashboard.scope.${overview.range}`);
  const compared = t(`dashboard.compared.${overview.range}`);
  const card = (
    key: keyof Figures,
    icon: KpiCardProps['icon'],
    tile: KpiCardProps['tile'],
    show: (value: number) => string,
    extra: Partial<KpiCardProps> = {},
  ): KpiCardProps => {
    const value = current[key];
    const change = changeOf(key, current, previous);
    const label = t(`dashboard.kpi.${key}.label`);
    return {
      icon,
      tile,
      label,
      definition: t(`dashboard.kpi.${key}.definition`, {
        minutes: overview.serviceLevel.onDemandMinutes,
      }),
      definitionLabel: t('dashboard.kpi.what', { name: label }),
      scope,
      ...(change.kind === 'none'
        ? {}
        : {
            delta: {
              value: t(`dashboard.change.${change.kind}`, { amount: change.amount }),
              direction: change.direction,
              sentiment: change.sentiment,
              comparedWith: compared,
            },
          }),
      ...(value === null ? { note: t('dashboard.kpi.none') } : { value: show(value) }),
      ...extra,
    } as KpiCardProps;
  };
  const minutes = (value: number) => t('dashboard.minutes', { value });
  const pct = (value: number) => `${value}%`;
  return [
    card('booked', 'package', 'blue', count, { highlight: true, href: '/deliveries' }),
    card('onTimePercent', 'clock', 'aqua', pct),
    card('toPickupMinutes', 'truck', 'violet', minutes),
    card('toDropoffMinutes', 'map-pin', 'slate', minutes),
    card('feesMinor', 'wallet', 'blue', money),
    card('failedPercent', 'alert-triangle', 'aqua', pct, {
      href: '/deliveries?show=attention',
    }),
    card('cancelled', 'x', 'violet', count),
    card('coldBreaches', 'alert-circle', 'slate', count),
  ];
}

/** A short label of an instant on the Market's clock: the hour, or the day. */
function bucketLabel(iso: string, bucket: 'hour' | 'day', zone: string, locale: string): string {
  const options: Intl.DateTimeFormatOptions =
    bucket === 'hour' ? { hour: 'numeric' } : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(new Date(iso));
}

function groupItems(rows: readonly GroupRow[], t: T, locale: string): BarListItem[] {
  return rows.map((row) => ({
    id: row.name,
    label: row.name,
    value: row.deliveries,
    display: formatCount(row.deliveries, false, locale),
    ...(row.onTimePercent === null
      ? {}
      : { detail: t('dashboard.on-time-detail', { percent: row.onTimePercent }) }),
  }));
}

/**
 * The Dashboard (package 72, the owner-approved mockup): what needs someone now, the range's KPI
 * cards against the period before, bookings by hour or day, live deliveries by status, the
 * on-time rate against the Market's target, couriers online, and the busiest sellers, service
 * areas and suburbs. Every part shows only with the key that reads it; times are in the Market's
 * zone, which the API sends with the figures.
 */
export default async function DashboardPage({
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
  const locale = await getLocale();
  const range = rangeOf((await searchParams).range);
  const keys = new Set(session.permissionKeys);
  const nav = visibleNavItems(adminNav, keys);
  const navHrefs = new Set(nav.map((item) => item.href.split('?')[0] ?? item.href));
  const reads = countReadsFor(keys);
  const [counts, overview, online] = await Promise.all([
    inboxCounts(session.accountId, session.permissionKeys, new Date()),
    loadOverview(keys, range),
    loadOnlineCouriers(keys),
  ]);
  if (overview.kind === 'signed-out' || online.kind === 'signed-out') redirect('/session-ended');
  const figures = reads.map((read) => ({ read, figure: counts[read.id] ?? null }));
  const allClear =
    figures.length > 0 && figures.every(({ figure }) => figure !== null && figure.count === 0);
  const title = t('home.title');
  const data = overview.kind === 'ok' ? overview.value : null;
  const zone = data?.timezone;
  return (
    <AdminShell session={session} activeId="home" title={title}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex items-center gap-3 text-2xl font-semibold">
              {title}
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success-bg px-2 py-0.5 text-xs font-medium text-success-fg">
                <span aria-hidden="true" className="size-2 rounded-full bg-success-fg" />
                {t('dashboard.live')}
              </span>
            </h1>
            <p className="text-fg-muted">{t('home.intro', { name: session.displayName })}</p>
          </div>
          {data === null ? null : (
            <nav aria-label={t('dashboard.range.label')}>
              <ul className="flex rounded-md border border-line-control bg-surface p-0.5">
                {RANGES.map((option) => (
                  <li key={option}>
                    <a
                      href={option === 'today' ? '/' : `/?range=${option}`}
                      aria-current={option === range ? 'page' : undefined}
                      className={`inline-flex min-h-10 items-center rounded px-3 text-sm font-medium ${option === range ? 'bg-selected text-link' : 'text-fg-secondary hover:bg-muted hover:text-fg'}`}
                    >
                      {t(`dashboard.range.${option}`)}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>

        {figures.length === 0 ? null : (
          <section aria-labelledby="home-now" className="flex flex-col gap-3">
            <h2 id="home-now" className="text-lg font-semibold">
              {t('home-now.title')}
            </h2>
            {allClear ? <p className="text-fg-muted">{t('home-now.all-clear')}</p> : null}
            <StatGrid label={t('home-now.title')}>
              {figures.map(({ read, figure }) => {
                const href = cardHref(read, navHrefs);
                return (
                  <StatCard
                    key={read.id}
                    icon={read.icon}
                    label={t(`home-now.${read.id}.label`)}
                    scope={t(`home-now.${read.id}.scope`)}
                    value={
                      figure === null ? '—' : formatCount(figure.count, figure.hasMore, locale)
                    }
                    tone={figure !== null && figure.count > 0 ? read.tone : 'neutral'}
                    {...(href === null ? {} : { href })}
                    {...(figure === null ? { error: t('home-now.error') } : {})}
                  />
                );
              })}
            </StatGrid>
          </section>
        )}

        {overview.kind === 'failed' ? (
          <LoadError message={t('dashboard.error')} retryLabel={t('load.retry')} />
        ) : null}

        {data === null || zone === undefined ? null : (
          <>
            <section aria-labelledby="dashboard-kpis" className="flex flex-col gap-3">
              <h2 id="dashboard-kpis" className="text-lg font-semibold">
                {t('dashboard.kpis')}
              </h2>
              <KpiStrip cards={kpiCards(data, t, locale)} />
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <div className="xl:col-span-2">
                <DashboardCard
                  id="dashboard-bookings"
                  title={t(`dashboard.bookings.title-${data.period.bucket}`)}
                  scope={t(`dashboard.compared.${data.range}`)}
                  action={{ href: '/deliveries', label: t('dashboard.bookings.action') }}
                >
                  <BookingsChart
                    title={t(`dashboard.bookings.title-${data.period.bucket}`)}
                    points={data.bookings.starts.flatMap((start, index) => {
                      const value = data.bookings.current[index];
                      return value === null || value === undefined
                        ? []
                        : [{ label: bucketLabel(start, data.period.bucket, zone, locale), value }];
                    })}
                    compare={data.bookings.starts.map((start, index) => ({
                      label: bucketLabel(start, data.period.bucket, zone, locale),
                      value: data.bookings.previous[index] ?? 0,
                    }))}
                    seriesLabel={t(`dashboard.series.${data.range}`)}
                    compareLabel={t(`dashboard.series.previous-${data.range}`)}
                    empty={t('dashboard.bookings.empty')}
                  />
                </DashboardCard>
              </div>
              <DashboardCard
                id="dashboard-live"
                title={t('dashboard.live-now.title')}
                scope={t('dashboard.live-now.scope', { attention: data.live.attention })}
                {...(nav.some((item) => item.id === 'live-map')
                  ? { action: { href: '/live-map', label: t('dashboard.live-now.action') } }
                  : {})}
              >
                <LiveDonut
                  title={t('dashboard.live-now.title')}
                  segments={LIVE_STATUSES.map((status, index): DonutSegment => {
                    const colours = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5'] as const;
                    return {
                      id: status,
                      label: t(`dashboard.status.${status}`),
                      value: data.live.byStatus[status] ?? 0,
                      colorKey:
                        status === 'DELIVERY_FAILED'
                          ? 'status-danger'
                          : status === 'RETURNING'
                            ? 'status-attention'
                            : colours[index % colours.length],
                    };
                  })}
                  empty={t('dashboard.live-now.empty')}
                />
              </DashboardCard>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <div className="xl:col-span-2">
                <DashboardCard
                  id="dashboard-on-time"
                  title={t('dashboard.on-time.title', { days: data.onTime.length })}
                  scope={t('dashboard.on-time.scope', {
                    target: data.serviceLevel.onTimeTargetPercent,
                    minutes: data.serviceLevel.onDemandMinutes,
                  })}
                >
                  <OnTimeChart
                    title={t('dashboard.on-time.title', { days: data.onTime.length })}
                    points={data.onTime.flatMap((day): ChartPoint[] =>
                      day.percent === null
                        ? []
                        : [
                            {
                              label: bucketLabel(day.start, 'day', zone, locale),
                              value: day.percent,
                            },
                          ],
                    )}
                    target={data.serviceLevel.onTimeTargetPercent}
                    seriesLabel={t('dashboard.on-time.series')}
                    targetLabel={t('dashboard.on-time.target', {
                      target: data.serviceLevel.onTimeTargetPercent,
                    })}
                    empty={t('dashboard.on-time.empty')}
                  />
                </DashboardCard>
              </div>
              <DashboardCard
                id="dashboard-couriers"
                title={t('dashboard.couriers.title')}
                scope={t('dashboard.couriers.scope')}
                {...(online.kind === 'failed' ? { error: t('dashboard.couriers.error') } : {})}
                {...(nav.some((item) => item.id === 'live-map')
                  ? { action: { href: '/live-map', label: t('dashboard.live-now.action') } }
                  : {})}
              >
                <dl className="grid grid-cols-3 gap-3">
                  {[
                    {
                      id: 'online',
                      value:
                        online.kind === 'ok'
                          ? formatCount(online.value.count, online.value.capped, locale)
                          : '—',
                    },
                    {
                      id: 'busy',
                      value: formatCount(data.live.couriersOnDelivery, false, locale),
                    },
                    {
                      id: 'idle',
                      value:
                        online.kind === 'ok' && !online.value.capped
                          ? formatCount(
                              Math.max(0, online.value.count - data.live.couriersOnDelivery),
                              false,
                              locale,
                            )
                          : '—',
                    },
                  ].map((stat) => (
                    <div key={stat.id} className="flex flex-col gap-1 rounded-md bg-muted p-3">
                      <dt className="text-xs text-fg-muted">
                        {t(`dashboard.couriers.${stat.id}`)}
                      </dt>
                      <dd className="text-2xl font-semibold text-fg">{stat.value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-fg-muted">{t('dashboard.couriers.note')}</p>
              </DashboardCard>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {(['sellers', 'areas', 'suburbs'] as const).map((group) => (
                <DashboardCard
                  key={group}
                  id={`dashboard-${group}`}
                  title={t(`dashboard.${group}.title`)}
                  scope={t(`dashboard.scope.${data.range}`)}
                >
                  <RankedBars
                    label={t(`dashboard.${group}.title`)}
                    items={groupItems(data[group], t, locale)}
                    empty={t('dashboard.group-empty')}
                  />
                </DashboardCard>
              ))}
            </div>
            <p className="text-xs text-fg-muted">
              {t('dashboard.footer', {
                zone,
                at: new Intl.DateTimeFormat(locale, {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone: zone,
                }).format(new Date(data.generatedAt)),
              })}
            </p>
          </>
        )}
      </div>
    </AdminShell>
  );
}

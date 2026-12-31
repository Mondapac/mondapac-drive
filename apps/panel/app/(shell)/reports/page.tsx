import {
  ActivityTable,
  Banner,
  DashboardCard,
  LoadError,
  formatCount,
  type ActivityColumn,
  type BarListItem,
  type ChartPoint,
  type KpiCardProps,
} from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  BookingsChart,
  KpiStrip,
  OnTimeChart,
  RankedBars,
} from '../../../src/dashboard/dashboard-charts.tsx';
import { AiSuggestion } from '../../../src/ai/ai-suggestion.tsx';
import { aiAvailable } from '../../../src/ai/load.ts';
import { ForecastAccuracyCard } from '../../../src/forecast/accuracy-card.tsx';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { HourChart } from '../../../src/reports/report-charts.tsx';
import { loadReport, REPORT_EXPORT, REPORT_VIEW } from '../../../src/reports/load.ts';
import {
  MAX_CUSTOM_DAYS,
  RANGES,
  changeOf,
  filterQuery,
  parseReportFilter,
  periodProblem,
  reportHref,
  type Figures,
  type GroupFigures,
  type Report,
  type ReportFilter,
} from '../../../src/reports/report.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('reports.title') };
}

type T = Awaited<ReturnType<typeof getTranslations>>;

const minor = (currency: string, locale: string) => {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return (value: number) => format.format(value / 10 ** digits);
};

/** The KPI cards of the period, each against the period before. */
function kpiCards(report: Report, t: T, locale: string): KpiCardProps[] {
  const { current, previous } = report;
  const count = (value: number) => formatCount(value, false, locale);
  const money = minor(report.currency, locale);
  const scope = t(`reports.scope.${report.range}`);
  const card = (
    key: keyof Figures,
    icon: KpiCardProps['icon'],
    tile: KpiCardProps['tile'],
    show: (value: number) => string,
    extra: Partial<KpiCardProps> = {},
  ): KpiCardProps => {
    const value = current[key];
    const change = changeOf(key, current, previous);
    const label = t(`reports.kpi.${key}.label`);
    return {
      icon,
      tile,
      label,
      definition: t(`reports.kpi.${key}.definition`, {
        minutes: report.serviceLevel.onDemandMinutes,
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
              comparedWith: t('reports.compared'),
            },
          }),
      ...(value === null ? { note: t('dashboard.kpi.none') } : { value: show(value) }),
      ...extra,
    } as KpiCardProps;
  };
  const minutes = (value: number) => t('dashboard.minutes', { value });
  const pct = (value: number) => `${value}%`;
  return [
    card('booked', 'package', 'blue', count, { highlight: true }),
    card('onTimePercent', 'clock', 'aqua', pct),
    card('toPickupMinutes', 'truck', 'violet', minutes),
    card('toDropoffMinutes', 'map-pin', 'slate', minutes),
    card('failedPercent', 'alert-triangle', 'blue', pct),
    card('coldBreaches', 'alert-circle', 'aqua', count),
    // Money figures only for a holder of reporting.money.view (the API answers null otherwise).
    ...(report.money
      ? [
          card('feePerDeliveryMinor', 'wallet', 'violet', money),
          card('courierCostPerDeliveryMinor', 'users', 'slate', money),
        ]
      : []),
  ];
}

/** A short label of an instant on the Market's clock: the hour, or the day. */
function bucketLabel(iso: string, bucket: 'hour' | 'day', zone: string, locale: string): string {
  const options: Intl.DateTimeFormatOptions =
    bucket === 'hour' ? { hour: 'numeric' } : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(new Date(iso));
}

/** An hour of the day (0 to 23) as the locale writes it, without a date. */
function hourLabel(hour: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, hour)),
  );
}

function groupColumns(
  t: T,
  locale: string,
  money: ((value: number) => string) | null,
  first: string,
): ActivityColumn<GroupFigures>[] {
  const pct = (value: number | null) => (value === null ? '—' : `${value}%`);
  return [
    { id: 'name', header: first, kind: 'title', cell: (row) => row.name || '—' },
    {
      id: 'booked',
      header: t('reports.column.booked'),
      kind: 'labelled',
      size: 'figure',
      align: 'end',
      cell: (row) => formatCount(row.booked, false, locale),
    },
    {
      id: 'on-time',
      header: t('reports.column.on-time'),
      kind: 'labelled',
      size: 'figure',
      align: 'end',
      cell: (row) => pct(row.onTimePercent),
    },
    {
      id: 'failed',
      header: t('reports.column.failed'),
      kind: 'labelled',
      size: 'figure',
      align: 'end',
      cell: (row) => pct(row.failedPercent),
    },
    ...(money === null
      ? []
      : [
          {
            id: 'fees',
            header: t('reports.column.fees'),
            kind: 'labelled',
            size: 'figure',
            align: 'end',
            cell: (row) => (row.feesMinor === null ? '—' : money(row.feesMinor)),
          } satisfies ActivityColumn<GroupFigures>,
        ]),
  ];
}

const reasonItems = (
  rows: readonly { readonly reason: string; readonly count: number }[],
  prefix: string,
  t: T,
  locale: string,
): BarListItem[] =>
  rows.map((row) => ({
    id: row.reason,
    label: t(`${prefix}.${row.reason}`),
    value: row.count,
    display: formatCount(row.count, false, locale),
  }));

/** The range links, the custom dates, the area and the export, as plain GET forms and links. */
async function Controls({
  filter,
  report,
  canExport,
}: {
  readonly filter: ReportFilter;
  readonly report: Report | null;
  readonly canExport: boolean;
}) {
  const t = await getTranslations();
  const areas = report?.serviceAreaCodes ?? [];
  const field =
    'min-h-10 rounded-md border border-line-control bg-surface px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label={t('reports.range.label')}>
          <ul className="flex rounded-md border border-line-control bg-surface p-0.5">
            {RANGES.filter((option) => option !== 'custom').map((option) => (
              <li key={option}>
                <a
                  href={reportHref(filter, { range: option })}
                  aria-current={option === filter.range ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center rounded px-3 text-sm font-medium ${option === filter.range ? 'bg-selected text-link' : 'text-fg-secondary hover:bg-muted hover:text-fg'}`}
                >
                  {t(`reports.range.${option}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {areas.length > 1 ? (
          <form method="get" action="/reports" className="flex items-center gap-2">
            <input type="hidden" name="range" value={filter.range} />
            {filter.range === 'custom' && filter.from !== null && filter.to !== null ? (
              <>
                <input type="hidden" name="from" value={filter.from} />
                <input type="hidden" name="to" value={filter.to} />
              </>
            ) : null}
            <label htmlFor="report-area" className="text-sm text-fg-secondary">
              {t('reports.area.label')}
            </label>
            <select id="report-area" name="area" defaultValue={filter.area ?? ''} className={field}>
              <option value="">{t('reports.area.all')}</option>
              {areas.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="min-h-10 rounded-md border border-line-control px-3 text-sm font-medium hover:bg-muted"
            >
              {t('reports.apply')}
            </button>
          </form>
        ) : null}
        {canExport && report !== null ? (
          <a
            href={`/reports/export.csv${filterQuery(filter)}`}
            className="inline-flex min-h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover"
            download
          >
            {t('reports.export')}
          </a>
        ) : null}
      </div>
      <form
        method="get"
        action="/reports"
        className="flex flex-wrap items-end gap-2"
        aria-label={t('reports.custom.label')}
      >
        <input type="hidden" name="range" value="custom" />
        {filter.area === null ? null : <input type="hidden" name="area" value={filter.area} />}
        <div className="flex flex-col gap-1">
          <label htmlFor="report-from" className="text-xs text-fg-muted">
            {t('reports.custom.from')}
          </label>
          <input
            id="report-from"
            type="date"
            name="from"
            required
            defaultValue={filter.from ?? report?.period.firstDay ?? ''}
            className={field}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="report-to" className="text-xs text-fg-muted">
            {t('reports.custom.to')}
          </label>
          <input
            id="report-to"
            type="date"
            name="to"
            required
            defaultValue={filter.to ?? report?.period.lastDay ?? ''}
            className={field}
          />
        </div>
        <button
          type="submit"
          className="min-h-10 rounded-md border border-line-control px-3 text-sm font-medium hover:bg-muted"
        >
          {t('reports.custom.show')}
        </button>
      </form>
    </div>
  );
}

/**
 * Reports (package 71, the owner-approved mockup): the period's KPI cards against the period
 * before, deliveries and on-time rate by hour or day, bookings by hour of day, why deliveries
 * failed or were cancelled, service areas and busiest sellers, how dispatch found couriers,
 * couriers' workload and the money. Today, 7 or 30 days or custom dates, one area or all; the
 * figures by day and area download as a CSV file. Figures only, in the Market's zone.
 */
export default async function ReportsPage({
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
  const title = t('reports.title');
  const keys = new Set(session.permissionKeys);
  if (!keys.has(REPORT_VIEW)) {
    return (
      <AdminShell session={session} activeId="reports" title={title}>
        <NoAccess scope="reports" />
      </AdminShell>
    );
  }
  const locale = await getLocale();
  const filter = parseReportFilter(await searchParams);
  const problem = periodProblem(filter);
  const [loaded, aiSummary] = await Promise.all([
    problem === null ? loadReport(keys, filter) : Promise.resolve(null),
    // Handoff 84: the AI summary's button shows only while the API offers it.
    problem === null ? aiAvailable('reporting/admin/report/ai-summary/status') : false,
  ]);
  if (loaded?.kind === 'signed-out') redirect('/session-ended');
  const data = loaded?.kind === 'ok' ? loaded.value : null;
  const zone = data?.timezone;
  const money = data === null ? (value: number) => String(value) : minor(data.currency, locale);
  const count = (value: number) => formatCount(value, false, locale);
  return (
    <AdminShell session={session} activeId="reports" title={title}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t('reports.intro')}</p>
        </div>
        <Controls filter={filter} report={data} canExport={keys.has(REPORT_EXPORT)} />

        {problem === null ? null : (
          <Banner tone="critical" title={t('reports.problem.title')}>
            {t(`reports.problem.${problem}`, { days: MAX_CUSTOM_DAYS })}
          </Banner>
        )}
        {loaded !== null && loaded.kind !== 'ok' ? (
          <LoadError message={t('reports.error')} retryLabel={t('load.retry')} />
        ) : null}

        {data === null || zone === undefined ? null : (
          <>
            <p className="text-sm text-fg-secondary">
              {t('reports.period', {
                first: data.period.firstDay,
                last: data.period.lastDay,
                area: data.serviceAreaCode ?? t('reports.area.all'),
              })}
            </p>
            <section aria-labelledby="reports-kpis" className="flex flex-col gap-3">
              <h2 id="reports-kpis" className="text-lg font-semibold">
                {t('reports.kpis')}
              </h2>
              <KpiStrip cards={kpiCards(data, t, locale)} />
            </section>
            {aiSummary ? (
              <AiSuggestion
                kind="report-summary"
                path="reporting/admin/report/ai-summary"
                body={{
                  range: filter.range,
                  ...(filter.range === 'custom' ? { from: filter.from, to: filter.to } : {}),
                  ...(filter.area === null ? {} : { area: filter.area }),
                }}
                csrfToken={session.csrfToken}
              />
            ) : null}

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <DashboardCard
                id="reports-deliveries"
                title={t(`reports.series.title-${data.period.bucket}`)}
                scope={t('reports.compared')}
              >
                <BookingsChart
                  title={t(`reports.series.title-${data.period.bucket}`)}
                  points={data.series.map((bucket) => ({
                    label: bucketLabel(bucket.start, data.period.bucket, zone, locale),
                    value: bucket.booked,
                  }))}
                  compare={data.series.map((bucket) => ({
                    label: bucketLabel(bucket.start, data.period.bucket, zone, locale),
                    value: bucket.previousBooked,
                  }))}
                  seriesLabel={t('reports.series.current')}
                  compareLabel={t('reports.series.previous')}
                  empty={t('reports.empty')}
                />
              </DashboardCard>
              <DashboardCard
                id="reports-on-time"
                title={t('reports.on-time.title')}
                scope={t('reports.on-time.scope', {
                  target: data.serviceLevel.onTimeTargetPercent,
                  minutes: data.serviceLevel.onDemandMinutes,
                })}
              >
                <OnTimeChart
                  title={t('reports.on-time.title')}
                  points={data.series.flatMap((bucket): ChartPoint[] =>
                    bucket.onTimePercent === null
                      ? []
                      : [
                          {
                            label: bucketLabel(bucket.start, data.period.bucket, zone, locale),
                            value: bucket.onTimePercent,
                          },
                        ],
                  )}
                  target={data.serviceLevel.onTimeTargetPercent}
                  seriesLabel={t('dashboard.on-time.series')}
                  targetLabel={t('dashboard.on-time.target', {
                    target: data.serviceLevel.onTimeTargetPercent,
                  })}
                  empty={t('reports.on-time.empty')}
                />
              </DashboardCard>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <div className="xl:col-span-2">
                <DashboardCard
                  id="reports-hours"
                  title={t('reports.hours.title')}
                  scope={t(`reports.scope.${data.range}`)}
                >
                  <HourChart
                    title={t('reports.hours.title')}
                    points={data.byHour.map((value, hour) => ({
                      label: hourLabel(hour, locale),
                      value,
                    }))}
                    seriesLabel={t('reports.hours.series')}
                    empty={t('reports.empty')}
                  />
                </DashboardCard>
              </div>
              <DashboardCard
                id="reports-reasons"
                title={t('reports.reasons.title')}
                scope={t(`reports.scope.${data.range}`)}
              >
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">
                      {t('reports.reasons.failed', { count: data.current.failed })}
                    </h3>
                    <RankedBars
                      label={t('reports.reasons.failed', { count: data.current.failed })}
                      items={reasonItems(data.reasons.failed, 'reports.failure', t, locale)}
                      empty={t('reports.reasons.none')}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">
                      {t('reports.reasons.cancelled', { count: data.current.cancelled })}
                    </h3>
                    <RankedBars
                      label={t('reports.reasons.cancelled', { count: data.current.cancelled })}
                      items={reasonItems(data.reasons.cancelled, 'reports.cancel', t, locale)}
                      empty={t('reports.reasons.none')}
                    />
                  </div>
                </div>
              </DashboardCard>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {(['areas', 'sellers'] as const).map((group) => (
                <DashboardCard
                  key={group}
                  id={`reports-${group}`}
                  title={t(`reports.${group}.title`)}
                  scope={t(`reports.scope.${data.range}`)}
                >
                  {data[group].length === 0 ? (
                    <p className="text-sm text-fg-muted">{t('dashboard.group-empty')}</p>
                  ) : (
                    <ActivityTable
                      caption={t(`reports.${group}.title`)}
                      columns={groupColumns(
                        t,
                        locale,
                        data.money ? money : null,
                        t(`reports.${group}.column`),
                      )}
                      rows={data[group]}
                      rowKey={(row) => row.key ?? row.name}
                    />
                  )}
                </DashboardCard>
              ))}
            </div>

            <div
              className={`grid grid-cols-1 gap-4 ${data.money ? 'xl:grid-cols-3' : 'xl:grid-cols-2'}`}
            >
              <DashboardCard
                id="reports-dispatch"
                title={t('reports.dispatch.title')}
                scope={
                  data.dispatch.offersPerDelivery === null
                    ? t(`reports.scope.${data.range}`)
                    : t('reports.dispatch.scope', { offers: data.dispatch.offersPerDelivery })
                }
              >
                <RankedBars
                  label={t('reports.dispatch.title')}
                  items={data.dispatch.outcomes.map((row) => ({
                    id: row.outcome,
                    label: t(`reports.dispatch.${row.outcome}`),
                    value: row.count,
                    display: count(row.count),
                  }))}
                  empty={t('reports.empty')}
                />
              </DashboardCard>
              <DashboardCard
                id="reports-couriers"
                title={t('reports.couriers.title')}
                scope={t(`reports.scope.${data.range}`)}
              >
                <dl className="grid grid-cols-2 gap-3">
                  {[
                    { id: 'active', value: count(data.couriers.activeCouriers) },
                    {
                      id: 'per-courier',
                      value: data.couriers.deliveriesPerCourier?.toString() ?? '—',
                    },
                    {
                      id: 'busy-minutes',
                      value:
                        data.couriers.busyMinutesPerDelivery === null
                          ? '—'
                          : t('dashboard.minutes', { value: data.couriers.busyMinutesPerDelivery }),
                    },
                    { id: 'busy-hours', value: data.couriers.busyHours.toString() },
                  ].map((stat) => (
                    <div key={stat.id} className="flex flex-col gap-1 rounded-md bg-muted p-3">
                      <dt className="text-xs text-fg-muted">{t(`reports.couriers.${stat.id}`)}</dt>
                      <dd className="text-2xl font-semibold text-fg">{stat.value}</dd>
                    </div>
                  ))}
                </dl>
              </DashboardCard>
              {data.money && (
                <DashboardCard
                  id="reports-money"
                  title={t('reports.money.title')}
                  scope={t(`reports.scope.${data.range}`)}
                >
                  <dl className="grid grid-cols-1 gap-3">
                    {[
                      { id: 'fees', value: money(data.current.feesMinor ?? 0) },
                      { id: 'courier-pay', value: money(data.current.courierCostMinor ?? 0) },
                      {
                        id: 'share',
                        value:
                          data.current.courierCostPercent === null
                            ? '—'
                            : `${data.current.courierCostPercent}%`,
                      },
                    ].map((stat) => (
                      <div key={stat.id} className="flex flex-col gap-1 rounded-md bg-muted p-3">
                        <dt className="text-xs text-fg-muted">{t(`reports.money.${stat.id}`)}</dt>
                        <dd className="text-xl font-semibold text-fg">{stat.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-3 text-xs text-fg-muted">{t('reports.money.note')}</p>
                </DashboardCard>
              )}
            </div>

            <p className="text-xs text-fg-muted">
              {t('reports.footer', {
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
        <ForecastAccuracyCard keys={keys} />
      </div>
    </AdminShell>
  );
}

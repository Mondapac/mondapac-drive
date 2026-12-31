import 'server-only';
import {
  ActivityTable,
  DashboardCard,
  formatCount,
  type ActivityColumn,
  type BarListItem,
  type ChartPoint,
  type KpiCardProps,
} from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import {
  BookingsChart,
  KpiStrip,
  OnTimeChart,
  RankedBars,
} from '../dashboard/dashboard-charts.tsx';
import { HourChart } from './report-charts.tsx';
import type { ReportCardsContext } from './report-page.tsx';
import { changeOf, type Figures, type GroupFigures, type Report } from './report.ts';

// The cards of each Reports page (package 108), moved here from the one Reports page of package
// 71. Each page draws only the cards the session may see (`may`), from the parts it asked the API
// for; a card whose part did not come draws nothing.

type T = Awaited<ReturnType<typeof getTranslations>>;

const minor = (currency: string, locale: string) => {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return (value: number) => format.format(value / 10 ** digits);
};

/** One KPI card of the period against the period before. */
function kpi(
  report: Report,
  t: T,
  locale: string,
  key: keyof Figures,
  icon: KpiCardProps['icon'],
  tile: KpiCardProps['tile'],
  show: (value: number) => string,
  extra: Partial<KpiCardProps> = {},
): KpiCardProps {
  const value = report.current[key];
  const change = changeOf(key, report.current, report.previous);
  const label = t(`reports.kpi.${key}.label`);
  return {
    icon,
    tile,
    label,
    definition: t(`reports.kpi.${key}.definition`, {
      minutes: report.serviceLevel.onDemandMinutes,
    }),
    definitionLabel: t('dashboard.kpi.what', { name: label }),
    scope: t(`reports.scope.${report.range}`),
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
}

const count = (locale: string) => (value: number) => formatCount(value, false, locale);
const pct = (value: number) => `${value}%`;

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

function KpiSection({ cards, t }: { readonly cards: KpiCardProps[]; readonly t: T }) {
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="reports-kpis" className="flex flex-col gap-3">
      <h2 id="reports-kpis" className="text-lg font-semibold">
        {t('reports.kpis')}
      </h2>
      <KpiStrip cards={cards} />
    </section>
  );
}

/** Deliveries: how many were booked, by hour or day against the period before, by hour of day. */
export async function DeliveriesCards({ report, locale, may }: ReportCardsContext) {
  const t = await getTranslations();
  const zone = report.timezone;
  const label = (iso: string) => bucketLabel(iso, report.period.bucket, zone, locale);
  const title = t(`reports.series.title-${report.period.bucket}`);
  return (
    <>
      <KpiSection
        t={t}
        cards={
          may('booked')
            ? [
                kpi(report, t, locale, 'booked', 'package', 'blue', count(locale), {
                  highlight: true,
                }),
              ]
            : []
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {may('by-period') && report.series !== undefined ? (
          <DashboardCard id="reports-deliveries" title={title} scope={t('reports.compared')}>
            <BookingsChart
              title={title}
              points={report.series.map((bucket) => ({
                label: label(bucket.start),
                value: bucket.booked,
              }))}
              compare={report.series.map((bucket) => ({
                label: label(bucket.start),
                value: bucket.previousBooked,
              }))}
              seriesLabel={t('reports.series.current')}
              compareLabel={t('reports.series.previous')}
              empty={t('reports.empty')}
            />
          </DashboardCard>
        ) : null}
        {may('by-hour') && report.byHour !== undefined ? (
          <DashboardCard
            id="reports-hours"
            title={t('reports.hours.title')}
            scope={t(`reports.scope.${report.range}`)}
          >
            <HourChart
              title={t('reports.hours.title')}
              points={report.byHour.map((value, hour) => ({
                label: hourLabel(hour, locale),
                value,
              }))}
              seriesLabel={t('reports.hours.series')}
              empty={t('reports.empty')}
            />
          </DashboardCard>
        ) : null}
      </div>
    </>
  );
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

/** Service quality: on time, times, failures, cold chain; on time against the target; reasons. */
export async function ServiceCards({ report, locale, may }: ReportCardsContext) {
  const t = await getTranslations();
  const zone = report.timezone;
  const minutes = (value: number) => t('dashboard.minutes', { value });
  const cards: KpiCardProps[] = [
    ...(may('on-time') ? [kpi(report, t, locale, 'onTimePercent', 'clock', 'aqua', pct)] : []),
    ...(may('to-pickup')
      ? [kpi(report, t, locale, 'toPickupMinutes', 'truck', 'violet', minutes)]
      : []),
    ...(may('to-dropoff')
      ? [kpi(report, t, locale, 'toDropoffMinutes', 'map-pin', 'slate', minutes)]
      : []),
    ...(may('failed')
      ? [kpi(report, t, locale, 'failedPercent', 'alert-triangle', 'blue', pct)]
      : []),
    ...(may('cold-breaches')
      ? [kpi(report, t, locale, 'coldBreaches', 'alert-circle', 'aqua', count(locale))]
      : []),
  ];
  const { reasons, series } = report;
  return (
    <>
      <KpiSection t={t} cards={cards} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {may('on-time-chart') && series !== undefined ? (
          <DashboardCard
            id="reports-on-time"
            title={t('reports.on-time.title')}
            scope={t('reports.on-time.scope', {
              target: report.serviceLevel.onTimeTargetPercent,
              minutes: report.serviceLevel.onDemandMinutes,
            })}
          >
            <OnTimeChart
              title={t('reports.on-time.title')}
              points={series.flatMap((bucket): ChartPoint[] =>
                bucket.onTimePercent === null
                  ? []
                  : [
                      {
                        label: bucketLabel(bucket.start, report.period.bucket, zone, locale),
                        value: bucket.onTimePercent,
                      },
                    ],
              )}
              target={report.serviceLevel.onTimeTargetPercent}
              seriesLabel={t('dashboard.on-time.series')}
              targetLabel={t('dashboard.on-time.target', {
                target: report.serviceLevel.onTimeTargetPercent,
              })}
              empty={t('reports.on-time.empty')}
            />
          </DashboardCard>
        ) : null}
        {may('reasons') && reasons !== undefined ? (
          <DashboardCard
            id="reports-reasons"
            title={t('reports.reasons.title')}
            scope={t(`reports.scope.${report.range}`)}
          >
            <div className="flex flex-col gap-4">
              {(['failed', 'cancelled'] as const).map((kind) => {
                const heading = t(`reports.reasons.${kind}`, { count: report.current[kind] });
                return (
                  <div key={kind} className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">{heading}</h3>
                    <RankedBars
                      label={heading}
                      items={reasonItems(
                        reasons[kind],
                        kind === 'failed' ? 'reports.failure' : 'reports.cancel',
                        t,
                        locale,
                      )}
                      empty={t('reports.reasons.none')}
                    />
                  </div>
                );
              })}
            </div>
          </DashboardCard>
        ) : null}
      </div>
    </>
  );
}

/** Dispatch: how each delivery found its courier, and offers per delivery. */
export async function DispatchCards({ report, locale, may }: ReportCardsContext) {
  const t = await getTranslations();
  const { dispatch } = report;
  if (!may('outcomes') || dispatch === undefined) return null;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <DashboardCard
        id="reports-dispatch"
        title={t('reports.dispatch.title')}
        scope={
          dispatch.offersPerDelivery === null
            ? t(`reports.scope.${report.range}`)
            : t('reports.dispatch.scope', { offers: dispatch.offersPerDelivery })
        }
      >
        <RankedBars
          label={t('reports.dispatch.title')}
          items={dispatch.outcomes.map((row) => ({
            id: row.outcome,
            label: t(`reports.dispatch.${row.outcome}`),
            value: row.count,
            display: count(locale)(row.count),
          }))}
          empty={t('reports.empty')}
        />
      </DashboardCard>
    </div>
  );
}

function StatGrid({
  stats,
  prefix,
  t,
  columns,
}: {
  readonly stats: readonly { readonly id: string; readonly value: string }[];
  readonly prefix: string;
  readonly t: T;
  readonly columns: 1 | 2;
}) {
  return (
    <dl className={`grid gap-3 ${columns === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {stats.map((stat) => (
        <div key={stat.id} className="flex flex-col gap-1 rounded-md bg-muted p-3">
          <dt className="text-xs text-fg-muted">{t(`${prefix}.${stat.id}`)}</dt>
          <dd className="text-2xl font-semibold text-fg">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Couriers: workload, and courier pay per delivery for a holder of the money key. */
export async function CouriersCards({ report, locale, may }: ReportCardsContext) {
  const t = await getTranslations();
  const { couriers } = report;
  const money = minor(report.currency, locale);
  const showPay = may('pay-per-delivery') && report.money;
  return (
    <>
      <KpiSection
        t={t}
        cards={
          showPay
            ? [kpi(report, t, locale, 'courierCostPerDeliveryMinor', 'users', 'slate', money)]
            : []
        }
      />
      {may('workload') && couriers !== undefined ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <DashboardCard
            id="reports-couriers"
            title={t('reports.couriers.title')}
            scope={t(`reports.scope.${report.range}`)}
          >
            <StatGrid
              t={t}
              prefix="reports.couriers"
              columns={2}
              stats={[
                { id: 'active', value: count(locale)(couriers.activeCouriers) },
                { id: 'per-courier', value: couriers.deliveriesPerCourier?.toString() ?? '—' },
                {
                  id: 'busy-minutes',
                  value:
                    couriers.busyMinutesPerDelivery === null
                      ? '—'
                      : t('dashboard.minutes', { value: couriers.busyMinutesPerDelivery }),
                },
                { id: 'busy-hours', value: couriers.busyHours.toString() },
              ]}
            />
          </DashboardCard>
        </div>
      ) : null}
    </>
  );
}

function groupColumns(
  t: T,
  locale: string,
  money: ((value: number) => string) | null,
  first: string,
): ActivityColumn<GroupFigures>[] {
  const percent = (value: number | null) => (value === null ? '—' : `${value}%`);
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
      cell: (row) => percent(row.onTimePercent),
    },
    {
      id: 'failed',
      header: t('reports.column.failed'),
      kind: 'labelled',
      size: 'figure',
      align: 'end',
      cell: (row) => percent(row.failedPercent),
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

/** Service areas or sellers: one table of the period's figures for each. */
export async function GroupCards({
  report,
  locale,
  may,
  group,
}: ReportCardsContext & { readonly group: 'areas' | 'sellers' }) {
  const t = await getTranslations();
  const rows = report[group];
  if (!may('table') || rows === undefined) return null;
  const money = report.money ? minor(report.currency, locale) : null;
  return (
    <DashboardCard
      id={`reports-${group}`}
      title={t(`reports.${group}.title`)}
      scope={t(`reports.scope.${report.range}`)}
    >
      {rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('dashboard.group-empty')}</p>
      ) : (
        <ActivityTable
          caption={t(`reports.${group}.title`)}
          columns={groupColumns(t, locale, money, t(`reports.${group}.column`))}
          rows={rows}
          rowKey={(row) => row.key ?? row.name}
        />
      )}
    </DashboardCard>
  );
}

/** Money: fee and courier pay per delivery, and the period's totals. Money key only. */
export async function MoneyCards({ report, locale, may }: ReportCardsContext) {
  const t = await getTranslations();
  if (!report.money) return <p className="text-fg-muted">{t('reports.money.hidden')}</p>;
  const money = minor(report.currency, locale);
  const cards: KpiCardProps[] = [
    ...(may('fee-per-delivery')
      ? [kpi(report, t, locale, 'feePerDeliveryMinor', 'wallet', 'violet', money)]
      : []),
    ...(may('pay-per-delivery')
      ? [kpi(report, t, locale, 'courierCostPerDeliveryMinor', 'users', 'slate', money)]
      : []),
  ];
  const { current } = report;
  return (
    <>
      <KpiSection t={t} cards={cards} />
      {may('totals') ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <DashboardCard
            id="reports-money"
            title={t('reports.money.title')}
            scope={t(`reports.scope.${report.range}`)}
          >
            <StatGrid
              t={t}
              prefix="reports.money"
              columns={1}
              stats={[
                { id: 'fees', value: money(current.feesMinor ?? 0) },
                { id: 'courier-pay', value: money(current.courierCostMinor ?? 0) },
                {
                  id: 'share',
                  value:
                    current.courierCostPercent === null ? '—' : `${current.courierCostPercent}%`,
                },
              ]}
            />
            <p className="mt-3 text-xs text-fg-muted">{t('reports.money.note')}</p>
          </DashboardCard>
        </div>
      ) : null}
    </>
  );
}

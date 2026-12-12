'use client';

import {
  BarList,
  ChartEmpty,
  DonutChart,
  KpiCard,
  LineAreaChart,
  type BarListItem,
  type ChartPoint,
  type DonutSegment,
  type KpiCardProps,
} from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

const CHART_HEIGHT = 260;

/** The labels every chart's "View as table" needs. */
function useTableLabels() {
  const t = useTranslations('dashboard.chart');
  return {
    viewAsTable: t('view-table'),
    viewAsChart: t('view-chart'),
    dateColumn: t('time-column'),
  };
}

/** A strip of KPI cards (a client boundary: the card's "?" opens on a tap). */
export function KpiStrip({ cards }: { readonly cards: readonly KpiCardProps[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <KpiCard key={card.label} {...card} />
      ))}
    </div>
  );
}

/** Bookings by hour or day against the period before. */
export function BookingsChart({
  title,
  points,
  compare,
  seriesLabel,
  compareLabel,
  empty,
}: {
  readonly title: string;
  readonly points: readonly ChartPoint[];
  readonly compare: readonly ChartPoint[];
  readonly seriesLabel: string;
  readonly compareLabel: string;
  readonly empty: string;
}) {
  const labels = useTableLabels();
  if ([...points, ...compare].every((point) => point.value === 0)) {
    return <ChartEmpty message={empty} height={CHART_HEIGHT} />;
  }
  return (
    <LineAreaChart
      title={title}
      points={points}
      compare={compare}
      seriesLabel={seriesLabel}
      compareLabel={compareLabel}
      formatValue={(value) => String(Math.round(value))}
      area
      height={CHART_HEIGHT}
      labels={labels}
    />
  );
}

/** On-time rate by day, with the Market's target as the dashed line. */
export function OnTimeChart({
  title,
  points,
  target,
  seriesLabel,
  targetLabel,
  empty,
}: {
  readonly title: string;
  readonly points: readonly ChartPoint[];
  readonly target: number;
  readonly seriesLabel: string;
  readonly targetLabel: string;
  readonly empty: string;
}) {
  const labels = useTableLabels();
  if (points.length === 0) return <ChartEmpty message={empty} height={CHART_HEIGHT} />;
  return (
    <LineAreaChart
      title={title}
      points={points}
      compare={points.map((point) => ({ label: point.label, value: target }))}
      seriesLabel={seriesLabel}
      compareLabel={targetLabel}
      formatValue={(value) => `${Math.round(value * 10) / 10}%`}
      formatTick={(value) => `${Math.round(value)}%`}
      height={CHART_HEIGHT}
      labels={labels}
    />
  );
}

/** Deliveries in each live status now. */
export function LiveDonut({
  title,
  segments,
  empty,
}: {
  readonly title: string;
  readonly segments: readonly DonutSegment[];
  readonly empty: string;
}) {
  const t = useTranslations('dashboard.chart');
  if (segments.every((segment) => segment.value === 0)) {
    return <ChartEmpty message={empty} height={CHART_HEIGHT} />;
  }
  return (
    <DonutChart
      title={title}
      segments={segments}
      formatValue={(value) => String(value)}
      otherLabel={t('other')}
      totalLabel={t('total')}
      labels={{
        viewAsTable: t('view-table'),
        viewAsChart: t('view-chart'),
        categoryColumn: t('status-column'),
        valueColumn: t('count-column'),
        shareColumn: t('share-column'),
      }}
    />
  );
}

export function RankedBars({
  label,
  items,
  empty,
}: {
  readonly label: string;
  readonly items: readonly BarListItem[];
  readonly empty: string;
}) {
  if (items.length === 0) return <p className="text-sm text-fg-muted">{empty}</p>;
  return <BarList label={label} items={items} />;
}

'use client';

import { ChartEmpty, LineAreaChart, type ChartPoint } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

const CHART_HEIGHT = 240;

/** Bookings by local hour of day: when the Market books (a client boundary for the chart). */
export function HourChart({
  title,
  points,
  seriesLabel,
  empty,
}: {
  readonly title: string;
  readonly points: readonly ChartPoint[];
  readonly seriesLabel: string;
  readonly empty: string;
}) {
  const t = useTranslations('dashboard.chart');
  if (points.every((point) => point.value === 0)) {
    return <ChartEmpty message={empty} height={CHART_HEIGHT} />;
  }
  return (
    <LineAreaChart
      title={title}
      points={points}
      seriesLabel={seriesLabel}
      formatValue={(value) => String(Math.round(value))}
      area
      height={CHART_HEIGHT}
      labels={{
        viewAsTable: t('view-table'),
        viewAsChart: t('view-chart'),
        dateColumn: t('time-column'),
      }}
    />
  );
}

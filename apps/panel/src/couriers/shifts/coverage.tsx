'use client';

import { Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { chartHours, hourLabel, longDayLabel } from './week.ts';
import type { CoverageHour } from '../types.ts';

/**
 * Couriers planned against deliveries expected, per hour, for one day. The bars are drawn from
 * the figures and hidden from assistive technology; the same figures are in a table under the
 * chart ("Show as table"), and the two series differ by fill and outline, not by colour alone.
 */
export function CoverageCard({
  date,
  hours,
}: {
  readonly date: string;
  readonly hours: readonly CoverageHour[];
}) {
  const t = useTranslations('shift-plans.coverage');
  const locale = useLocale();
  const shown = chartHours(hours);
  const top = Math.max(1, ...shown.map((entry) => Math.max(entry.planned, entry.expected)));
  const day = longDayLabel(date, locale);
  const one = (value: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
  return (
    <Card title={t('title', { day })}>
      {shown.every((entry) => entry.planned === 0 && entry.expected === 0) ? (
        <p className="text-fg-muted">{t('empty')}</p>
      ) : (
        <>
          <div
            role="img"
            aria-label={t('chart-label', { day })}
            className="flex h-40 items-end gap-1"
          >
            {shown.map((entry) => (
              <div key={entry.hour} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <div className="flex h-32 w-full items-end justify-center gap-0.5">
                  <i
                    className="block w-1/2 rounded-t-sm bg-accent"
                    style={{ height: `${(entry.planned / top) * 100}%` }}
                  />
                  <i
                    className="block w-1/2 rounded-t-sm border-2 border-b-0 border-attention-fg bg-attention-bg"
                    style={{ height: `${(entry.expected / top) * 100}%` }}
                  />
                </div>
                <span className="text-xs text-fg-muted">{hourLabel(entry.hour, locale)}</span>
              </div>
            ))}
          </div>
          <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-fg-muted">
            <span className="inline-flex items-center gap-2">
              <i className="inline-block size-3 rounded-sm bg-accent" aria-hidden="true" />
              {t('planned')}
            </span>
            <span className="inline-flex items-center gap-2">
              <i
                className="inline-block size-3 rounded-sm border-2 border-attention-fg bg-attention-bg"
                aria-hidden="true"
              />
              {t('expected')}
            </span>
          </p>
          <details>
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium text-link">
              {t('table-toggle')}
            </summary>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <caption className="sr-only">{t('title', { day })}</caption>
                <thead className="bg-muted text-fg-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t('hour')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('planned')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t('expected')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row">
                  {shown.map((entry) => (
                    <tr key={entry.hour}>
                      <th scope="row" className="px-3 py-2 text-start font-normal">
                        {hourLabel(entry.hour, locale)}
                      </th>
                      <td className="px-3 py-2 text-end tabular-nums">{entry.planned}</td>
                      <td className="px-3 py-2 text-end tabular-nums">{one(entry.expected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Card>
  );
}

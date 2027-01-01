'use client';

import { Card, EmptyState, StackedBarChart, StatCard, StatGrid } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { dateText, moneyText, spentPercent, type CostReport } from './model.ts';
import { BudgetBar } from './parts.tsx';

/** What campaigns cost in a period: paid and shadow apart, then by campaign and by day. */
export function CostReportView({ report }: { readonly report: CostReport }) {
  const t = useTranslations('incentives.report');
  const tKind = useTranslations('incentives.kind');
  const tChart = useTranslations('dashboard.chart');
  const locale = useLocale();
  const { currency } = report;
  const money = (amount: string) => moneyText(amount, currency, locale);
  const capped = report.monthlyBudget.amount !== '0';
  const empty =
    report.byCampaign.length === 0 && report.granted.amount === '0' && report.shadow.amount === '0';

  return (
    <div className="flex flex-col gap-4">
      <StatGrid label={t('totals')}>
        <StatCard
          icon="wallet"
          label={t('granted')}
          value={money(report.granted.amount)}
          scope={t('period')}
        />
        <StatCard
          icon="clock"
          label={t('shadow')}
          value={money(report.shadow.amount)}
          scope={t('shadow-scope')}
        />
        <StatCard
          icon="bar-chart"
          label={t('month-used')}
          value={money(report.monthUsed.amount)}
          scope={
            capped
              ? t('month-percent', {
                  percent: spentPercent(report.monthUsed, report.monthlyBudget),
                })
              : t('no-cap')
          }
        />
      </StatGrid>
      {capped ? (
        <Card title={t('month-title')}>
          <BudgetBar campaign={{ spent: report.monthUsed, budget: report.monthlyBudget }} />
        </Card>
      ) : null}
      {empty ? (
        <EmptyState icon="bar-chart" size="card" title={t('empty.title')} body={t('empty.body')} />
      ) : (
        <>
          <Card title={t('by-day')}>
            <StackedBarChart
              title={t('by-day')}
              series={[
                { id: 'granted', label: t('granted') },
                { id: 'shadow', label: t('shadow') },
              ]}
              points={report.byDay.map((day) => ({
                label: dateText(day.date, locale),
                values: {
                  granted: Number(day.granted.amount),
                  shadow: Number(day.shadow.amount),
                },
              }))}
              formatValue={(value) => money(String(Math.round(value)))}
              otherLabel={t('other')}
              totalLabel={t('total')}
              labels={{
                viewAsTable: tChart('view-table'),
                viewAsChart: tChart('view-chart'),
                dateColumn: tChart('time-column'),
              }}
            />
          </Card>
          <Card title={t('by-campaign')} flush>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-subtle text-fg-muted">
                  <tr>
                    {(['campaign', 'kind'] as const).map((id) => (
                      <th key={id} scope="col" className="px-4 py-2 text-start font-medium">
                        {t(id)}
                      </th>
                    ))}
                    {(['granted', 'shadow', 'awards', 'couriers'] as const).map((id) => (
                      <th key={id} scope="col" className="px-4 py-2 text-end font-medium">
                        {t(id)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row">
                  {report.byCampaign.map((row) => (
                    <tr key={row.campaignId}>
                      <th scope="row" className="px-4 py-2 text-start font-medium">
                        <a className="text-link underline" href={`/incentives/${row.campaignId}`}>
                          {row.name}
                        </a>
                      </th>
                      <td className="px-4 py-2">{tKind(row.kind)}</td>
                      <td className="px-4 py-2 text-end tabular-nums">
                        {money(row.granted.amount)}
                      </td>
                      <td className="px-4 py-2 text-end tabular-nums">
                        {money(row.shadow.amount)}
                      </td>
                      <td className="px-4 py-2 text-end tabular-nums">{row.awards}</td>
                      <td className="px-4 py-2 text-end tabular-nums">{row.couriers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

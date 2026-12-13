import { CARD_TABLE } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { formatMonth } from './days.ts';
import type { EarningsPeriod } from './types.ts';

/** An agent's earnings by month, newest first, with the months' totals in the footer. */
export async function EarningsTable({ periods }: { readonly periods: readonly EarningsPeriod[] }) {
  const t = await getTranslations('agents');
  const locale = await getLocale();
  const rows = [...periods].reverse();
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('earnings.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.period')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.driver-earnings')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.commission')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.deliveries')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((row) => (
            <tr key={row.period} className={CARD_TABLE.row}>
              <td className={`${CARD_TABLE.cell} font-medium`}>
                {formatMonth(row.period, locale)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.driver-earnings')}
              >
                {formatMoney(row.driverEarnings, locale)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.commission')}
              >
                {formatMoney(row.commission, locale)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.deliveries')}
              >
                {row.lineCount}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

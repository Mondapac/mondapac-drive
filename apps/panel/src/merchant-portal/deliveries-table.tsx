import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import Link from 'next/link';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { DeliveryStatusBadge } from '../deliveries/status-badge.tsx';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import type { DeliverySummaryRow } from './types.ts';

export async function DeliveriesTable({
  rows,
  emptyKey,
}: {
  readonly rows: readonly DeliverySummaryRow[];
  readonly emptyKey: 'none' | 'filtered';
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (rows.length === 0) {
    return (
      <EmptyState
        icon="package"
        title={t(`merchantPortal.deliveries.empty.${emptyKey}.title`)}
        body={t(`merchantPortal.deliveries.empty.${emptyKey}.body`)}
        size="compact"
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('merchantPortal.deliveries.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['delivery', 'status', 'route', 'booked', 'price'] as const).map((key) => (
              <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                {t(`merchantPortal.deliveries.column.${key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((row) => (
            <tr key={row.id} className={CARD_TABLE.row}>
              <td className={`${CARD_TABLE.cell} break-all`}>
                <Link
                  href={`/merchant/deliveries/${row.id}`}
                  className="font-medium text-link underline"
                >
                  {row.externalReference}
                </Link>
                {row.number === null ? null : (
                  <span className="block text-xs text-fg-muted">#{row.number}</span>
                )}
              </td>
              <td className={CARD_TABLE.corner}>
                <DeliveryStatusBadge
                  status={row.status}
                  label={t(`deliveries.status.${row.status}`)}
                />
              </td>
              <td
                className={CARD_TABLE.labelled}
                data-label={t('merchantPortal.deliveries.column.route')}
              >
                {t('deliveries.route', { from: row.pickupPostcode, to: row.dropoffPostcode })}
              </td>
              <td
                className={CARD_TABLE.labelled}
                data-label={t('merchantPortal.deliveries.column.booked')}
              >
                {shortInstant(row.createdAt, locale, zone)}
              </td>
              <td
                className={CARD_TABLE.labelled}
                data-label={t('merchantPortal.deliveries.column.price')}
              >
                {formatMoney(row.total, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

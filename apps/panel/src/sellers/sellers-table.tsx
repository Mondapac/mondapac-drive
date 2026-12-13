import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { shortInstant } from '../shared/format.ts';
import { sellerHref } from './query.ts';
import type { SellerRange, SellerRow } from './types.ts';

/**
 * The seller list: one row per pickup point with its suburb, deliveries, failure rate, late
 * pickups and last booking. The name opens the seller's page. A failure rate or late count above
 * zero is a number, not a colour only: the badge carries words for a screen reader.
 */
export async function SellersTable({
  sellers,
  days,
  searching,
}: {
  readonly sellers: readonly SellerRow[];
  readonly days: SellerRange;
  readonly searching: boolean;
}) {
  const t = await getTranslations('sellers');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (sellers.length === 0) {
    return (
      <EmptyState
        icon="store"
        title={searching ? t('empty.search-title') : t('empty.title')}
        body={searching ? t('empty.search-body') : t('empty.body', { days })}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('table-caption', { days })}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.seller')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.pickup')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.deliveries')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.failure-rate')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.late-pickups')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.last-booking')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {sellers.map((seller) => (
            <tr key={seller.sellerKey} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                  href={sellerHref(seller.sellerKey, days)}
                >
                  {seller.name}
                </a>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.pickup')}>
                <span className="break-words">
                  {seller.pickupSuburb === null
                    ? seller.pickupPostcode
                    : `${seller.pickupSuburb} ${seller.pickupPostcode}`}
                </span>
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.deliveries')}
              >
                {seller.deliveries}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.failure-rate')}
              >
                {seller.failureRatePercent > 0 ? (
                  <Badge tone={seller.failureRatePercent >= 10 ? 'critical' : 'attention'}>
                    {t('percent', { value: seller.failureRatePercent })}
                  </Badge>
                ) : (
                  t('percent', { value: 0 })
                )}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.late-pickups')}
              >
                {seller.latePickups > 0 ? (
                  <Badge tone="attention">{seller.latePickups}</Badge>
                ) : (
                  seller.latePickups
                )}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.last-booking')}>
                <span className="tabular-nums">
                  {shortInstant(seller.lastBookedAt, locale, zone)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { Badge, CARD_TABLE, EmptyState, StatCard, StatGrid } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { deliveryLabel } from '../deliveries/types.ts';
import { dateFormat } from '../shared/intl.ts';
import { formatInstant } from '../shared/format.ts';
import type { LatePickup, SellerDay, SellerRow } from './types.ts';

/** The three figures of the window: deliveries, failure rate and late pickups. */
export async function SellerStats({
  seller,
  days,
}: {
  readonly seller: SellerRow;
  readonly days: number;
}) {
  const t = await getTranslations('sellers');
  const scope = t('window', { days });
  return (
    <StatGrid label={t('stats-label')}>
      <StatCard
        icon="package"
        label={t('label.deliveries')}
        value={String(seller.deliveries)}
        scope={t('stat.deliveries-scope', {
          delivered: seller.delivered,
          cancelled: seller.cancelled,
          days,
        })}
      />
      <StatCard
        icon="alert-triangle"
        label={t('label.failure-rate')}
        value={t('percent', { value: seller.failureRatePercent })}
        scope={t('stat.failure-scope', { failed: seller.failed })}
        tone={seller.failureRatePercent >= 10 ? 'critical' : 'neutral'}
      />
      <StatCard
        icon="clock"
        label={t('label.late-pickups')}
        value={String(seller.latePickups)}
        scope={scope}
        tone={seller.latePickups > 0 ? 'attention' : 'neutral'}
      />
    </StatGrid>
  );
}

/** Day of the Market's calendar ("Mon 14 Dec"); the API sends it as text, so no zone shifts it. */
function dayLabel(day: string, locale: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return dateFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Deliveries per day as a table with a bar beside each count. The table is the whole content; the
 * bar is only a picture of it, so it is hidden from a screen reader.
 */
export async function SellerDays({ days: all }: { readonly days: readonly SellerDay[] }) {
  const t = await getTranslations('sellers');
  const locale = await getLocale();
  // Busy days only, newest first: a seller books on a few days of the window.
  const days = all.filter((entry) => entry.deliveries > 0 || entry.latePickups > 0).reverse();
  if (days.length === 0) return <p className="text-sm text-fg-muted">{t('days.empty')}</p>;
  const most = Math.max(1, ...days.map((entry) => entry.deliveries));
  return (
    <div className="relative max-h-96 overflow-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('days.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('days.day')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.deliveries')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('days.failed')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.late-pickups')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {days.map((entry) => (
            <tr key={entry.day} className={CARD_TABLE.row}>
              <th scope="row" className={`${CARD_TABLE.cell} font-medium`}>
                {dayLabel(entry.day, locale)}
              </th>
              <td className={CARD_TABLE.labelled} data-label={t('label.deliveries')}>
                <span className="flex items-center gap-3">
                  <span className="w-8 tabular-nums">{entry.deliveries}</span>
                  <span aria-hidden="true" className="h-2 w-40 max-w-full rounded-full bg-muted">
                    <span
                      className="block h-2 rounded-full bg-accent"
                      style={{ width: `${Math.round((entry.deliveries / most) * 100)}%` }}
                    />
                  </span>
                </span>
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('days.failed')}
              >
                {entry.failed}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.late-pickups')}
              >
                {entry.latePickups}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The newest late pickups (the courier waited longer than the Market's limit), each a delivery link. */
export async function LatePickupsTable({ pickups }: { readonly pickups: readonly LatePickup[] }) {
  const t = await getTranslations('sellers');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (pickups.length === 0) {
    return <EmptyState icon="clock" title={t('late.empty-title')} body={t('late.empty-body')} />;
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('late.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('late.delivery')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('late.when')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('late.waited')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {pickups.map((pickup) => (
            <tr key={pickup.deliveryId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-all font-semibold text-link underline"
                  href={`/deliveries/${pickup.deliveryId}`}
                >
                  {deliveryLabel(pickup)}
                </a>
                {pickup.number === null ? null : (
                  <div className="break-all text-xs text-fg-muted">{pickup.externalReference}</div>
                )}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('late.when')}>
                <span className="tabular-nums">{formatInstant(pickup.at, locale, zone)}</span>
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('late.waited')}
              >
                <Badge tone="attention">{t('late.minutes', { value: pickup.waitedMinutes })}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

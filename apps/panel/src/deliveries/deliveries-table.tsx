import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { formatInstant } from '../shared/format.ts';
import { shortId } from './names.ts';
import { DeliveryStatusBadge } from './status-badge.tsx';
import { deliveryLabel, type DeliveryRow } from './types.ts';

/**
 * The delivery list: one row per delivery, its number linking to the detail. The seller is the
 * pickup contact; the drop-off shows the suburb (or postcode) only, never the recipient. The
 * promised time is in the given zone, and a late delivery says so.
 */
export async function DeliveriesTable({
  items,
  couriers,
  zone,
  sort,
}: {
  /** The booked-order sort of the first column: the order in view and the link that flips it. */
  readonly sort?: { readonly oldest: boolean; readonly href: string };
  readonly items: readonly DeliveryRow[];
  readonly couriers: ReadonlyMap<string, string>;
  readonly zone: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  if (items.length === 0) {
    return (
      <EmptyState
        icon="package"
        title={t('deliveries.empty.title')}
        body={t('deliveries.empty.body')}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('deliveries.table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th
              scope="col"
              className="px-4 py-3 font-medium"
              {...(sort === undefined
                ? {}
                : { 'aria-sort': sort.oldest ? ('ascending' as const) : ('descending' as const) })}
            >
              {sort === undefined ? (
                t('deliveries.label.delivery')
              ) : (
                <a
                  className="inline-flex min-h-12 items-center gap-1 text-link underline"
                  href={sort.href}
                  title={t(sort.oldest ? 'deliveries.sort.to-newest' : 'deliveries.sort.to-oldest')}
                >
                  {t('deliveries.label.delivery')}
                  <span aria-hidden="true">{sort.oldest ? '↑' : '↓'}</span>
                  <span className="sr-only">
                    {t(sort.oldest ? 'deliveries.sort.oldest' : 'deliveries.sort.newest')}
                  </span>
                </a>
              )}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('deliveries.label.status')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('deliveries.label.seller-route')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('deliveries.label.promised')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('deliveries.label.courier')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('deliveries.label.total')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {items.map((row) => (
            <tr key={row.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-all font-semibold text-link underline"
                  href={`/deliveries/${row.id}`}
                >
                  {deliveryLabel(row)}
                </a>
                <div className="flex flex-wrap items-center gap-1 text-xs text-fg-muted">
                  {row.number === null ? null : (
                    <span className="break-all">{row.externalReference}</span>
                  )}
                  {row.temperature === 'ambient' ? null : (
                    <Badge tone="info">{t(`deliveries.temperature.${row.temperature}`)}</Badge>
                  )}
                  {row.attempt > 1 ? (
                    <span>{t('deliveries.list.attempt', { attempt: row.attempt })}</span>
                  ) : null}
                </div>
              </td>
              <td className={CARD_TABLE.corner}>
                <div className="flex flex-col items-start gap-1">
                  <DeliveryStatusBadge
                    status={row.status}
                    label={t(`deliveries.status.${row.status}`)}
                  />
                  {row.exception == null ? null : (
                    <Badge tone="critical">{t(`deliveries.exception.${row.exception}`)}</Badge>
                  )}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.seller-route')}>
                <span className="break-words">{row.sellerName ?? '-'}</span>
                <div className="text-xs text-fg-muted">
                  {t('deliveries.list.to', {
                    place:
                      row.dropoffSuburb === undefined
                        ? row.dropoffPostcode
                        : `${row.dropoffSuburb} ${row.dropoffPostcode}`,
                  })}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.promised')}>
                <span className="tabular-nums">{formatInstant(row.promisedBy, locale, zone)}</span>
                {row.late ? (
                  <div>
                    <Badge tone="critical">{t('deliveries.list.late')}</Badge>
                  </div>
                ) : null}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.courier')}>
                {row.courierId === undefined ? (
                  <span className="text-fg-muted">{t('deliveries.detail.no-courier')}</span>
                ) : (
                  <span className="break-words">
                    {couriers.get(row.courierId) ?? shortId(row.courierId)}
                  </span>
                )}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('deliveries.label.total')}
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

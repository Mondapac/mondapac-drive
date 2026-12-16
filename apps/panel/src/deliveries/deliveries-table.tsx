import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { formatInstant } from '../shared/format.ts';
import { BULK_FORM_ID, DEFAULT_COLUMNS, type ColumnId } from './columns.ts';
import { shortId } from './names.ts';
import { DeliveryStatusBadge } from './status-badge.tsx';
import { deliveryLabel, type DeliveryRow } from './types.ts';

/** A sortable column header: the list's order in that column now, and the link that flips it. */
export interface ColumnSort {
  /** Null when the list is sorted by another column. */
  readonly state: 'ascending' | 'descending' | null;
  readonly href: string;
  /** Message key of the order now (null when not sorted by it), and of what the link does. */
  readonly nowKey: string | null;
  readonly toKey: string;
}

const HEAD = 'px-4 py-3 font-medium';

/**
 * The delivery list: one row per delivery, its number linking to the detail. The seller is the
 * pickup contact; the drop-off shows the suburb (or postcode) only, never the recipient. The
 * promised time is in the given zone, and a late delivery says so. The Delivery and Fee headers
 * sort the list; the optional columns are the column picker's; with `selectable` each row has a
 * checkbox of the bulk actions form.
 */
export async function DeliveriesTable({
  items,
  couriers,
  zone,
  sort,
  columns = new Set(DEFAULT_COLUMNS),
  selectable = false,
}: {
  readonly sort?: { readonly booked: ColumnSort; readonly fee: ColumnSort };
  readonly items: readonly DeliveryRow[];
  readonly couriers: ReadonlyMap<string, string>;
  readonly zone: string;
  readonly columns?: ReadonlySet<ColumnId>;
  readonly selectable?: boolean;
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
  const shows = (id: ColumnId) => columns.has(id);
  const sortHeader = (label: string, column: ColumnSort | undefined, end = false) => (
    <th
      scope="col"
      className={`${HEAD}${end ? ' text-end' : ''}`}
      {...(column?.state == null ? {} : { 'aria-sort': column.state })}
    >
      {column === undefined ? (
        label
      ) : (
        <a
          className="inline-flex min-h-12 items-center gap-1 text-link underline"
          href={column.href}
          title={t(column.toKey)}
        >
          {label}
          {column.state === null ? null : (
            <span aria-hidden="true">{column.state === 'ascending' ? '↑' : '↓'}</span>
          )}
          {column.nowKey === null ? null : <span className="sr-only">{t(column.nowKey)}</span>}
        </a>
      )}
    </th>
  );
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('deliveries.table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {selectable ? (
              <th scope="col" className={`${HEAD} w-12`}>
                <span className="sr-only">{t('deliveries.bulk.pick-column')}</span>
              </th>
            ) : null}
            {sortHeader(t('deliveries.label.delivery'), sort?.booked)}
            {shows('status') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.status')}
              </th>
            ) : null}
            {shows('seller') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.seller-route')}
              </th>
            ) : null}
            {shows('promised') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.promised')}
              </th>
            ) : null}
            {shows('courier') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.courier')}
              </th>
            ) : null}
            {shows('booked') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.created')}
              </th>
            ) : null}
            {shows('vehicle') ? (
              <th scope="col" className={HEAD}>
                {t('deliveries.label.vehicle')}
              </th>
            ) : null}
            {shows('fee') ? sortHeader(t('deliveries.label.total'), sort?.fee, true) : null}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {items.map((row) => (
            <tr key={row.id} className={CARD_TABLE.row}>
              {selectable ? (
                <td className={CARD_TABLE.cell}>
                  <input
                    type="checkbox"
                    name="pick"
                    value={row.id}
                    form={BULK_FORM_ID}
                    data-vehicle={row.vehicle}
                    aria-label={t('deliveries.bulk.pick', { delivery: deliveryLabel(row) })}
                    className="size-5"
                  />
                </td>
              ) : null}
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
              {shows('status') ? (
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
              ) : null}
              {shows('seller') ? (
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
              ) : null}
              {shows('promised') ? (
                <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.promised')}>
                  <span className="tabular-nums">
                    {formatInstant(row.promisedBy, locale, zone)}
                  </span>
                  {row.late ? (
                    <div>
                      <Badge tone="critical">{t('deliveries.list.late')}</Badge>
                    </div>
                  ) : null}
                </td>
              ) : null}
              {shows('courier') ? (
                <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.courier')}>
                  {row.courierId === undefined ? (
                    <span className="text-fg-muted">{t('deliveries.detail.no-courier')}</span>
                  ) : (
                    <span className="break-words">
                      {couriers.get(row.courierId) ?? shortId(row.courierId)}
                    </span>
                  )}
                </td>
              ) : null}
              {shows('booked') ? (
                <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.created')}>
                  <span className="tabular-nums">{formatInstant(row.createdAt, locale, zone)}</span>
                </td>
              ) : null}
              {shows('vehicle') ? (
                <td className={CARD_TABLE.labelled} data-label={t('deliveries.label.vehicle')}>
                  {t(`deliveries.vehicle.${row.vehicle}`)}
                </td>
              ) : null}
              {shows('fee') ? (
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('deliveries.label.total')}
                >
                  {formatMoney(row.total, locale)}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

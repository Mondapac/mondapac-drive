import { Badge, CARD_TABLE, EmptyState, type BadgeTone } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import type { IncidentRow, IncidentStatus } from './types.ts';

export const STATUS_TONE: Readonly<Record<IncidentStatus, BadgeTone>> = {
  open: 'attention',
  investigating: 'info',
  resolved: 'success',
  closed: 'neutral',
};

/**
 * The incidents, newest first: type and summary open the incident; the delivery, the seller and
 * courier, the status (overdue in words, not only colour), the owner and the due time.
 */
export async function IncidentsTable({
  rows,
  couriers,
  me,
  emptyBody,
}: {
  readonly rows: readonly IncidentRow[];
  readonly couriers: ReadonlyMap<string, string>;
  readonly me: string;
  readonly emptyBody: string;
}) {
  const t = await getTranslations('incidents');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (rows.length === 0) {
    return <EmptyState icon="alert-triangle" title={t('empty.title')} body={emptyBody} />;
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.incident')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.status')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.delivery')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.owner')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.due')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((row) => (
            <tr key={row.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                  href={`/incidents/${row.id}`}
                >
                  {t(`type.${row.type}`)}
                </a>
                <div className="line-clamp-2 break-words text-sm text-fg-muted">{row.summary}</div>
                <div className="text-xs text-fg-muted">
                  {t(`source.${row.source}`)}
                  {' · '}
                  <span className="tabular-nums">{shortInstant(row.reportedAt, locale, zone)}</span>
                </div>
              </td>
              <td className={CARD_TABLE.corner}>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
                  {row.overdue ? <Badge tone="critical">{t('overdue')}</Badge> : null}
                  {row.creditStatus === 'pending' ? (
                    <Badge tone="attention">{t('credit-waiting')}</Badge>
                  ) : null}
                  {row.creditStatus === 'approved' && row.creditAmount !== null ? (
                    <Badge tone="neutral">
                      {t('credited', {
                        amount: formatMoney(
                          { amount: row.creditAmount, currency: row.currency ?? 'AUD' },
                          locale,
                        ),
                      })}
                    </Badge>
                  ) : null}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.delivery')}>
                {row.deliveryId === null ? (
                  <span className="text-fg-muted">{t('no-delivery')}</span>
                ) : (
                  <a
                    className="inline-flex min-h-12 items-center font-medium text-link underline"
                    href={`/deliveries/${row.deliveryId}`}
                  >
                    {row.deliveryNumber === null
                      ? shortId(row.deliveryId)
                      : `#${row.deliveryNumber}`}
                  </a>
                )}
                <div className="break-words text-xs text-fg-muted">
                  {[
                    row.sellerName,
                    row.courierId === null
                      ? null
                      : (couriers.get(row.courierId) ?? shortId(row.courierId)),
                  ]
                    .filter((part) => part !== null)
                    .join(' · ')}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.owner')}>
                {row.ownerId === null
                  ? t('unowned')
                  : row.ownerId === me
                    ? t('you')
                    : shortId(row.ownerId)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.due')}>
                <span
                  className={`tabular-nums ${row.overdue ? 'font-medium text-critical-fg' : ''}`}
                >
                  {row.status === 'open' || row.status === 'investigating'
                    ? shortInstant(row.dueAt, locale, zone)
                    : '-'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

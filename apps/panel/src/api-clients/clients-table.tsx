import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { shortInstant } from '../shared/format.ts';
import type { ClientRow } from './query.ts';

/** One row per API client: status, active keys and webhook endpoints; the name opens it. */
export async function ClientsTable({
  rows,
  searching,
}: {
  readonly rows: readonly ClientRow[];
  readonly searching: boolean;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (rows.length === 0) {
    return (
      <EmptyState
        icon="key"
        title={t(searching ? 'api-clients.empty.search-title' : 'api-clients.empty.title')}
        body={t(searching ? 'api-clients.empty.search-body' : 'api-clients.empty.body')}
      />
    );
  }
  const count = (value: number | null) =>
    value === null ? t('api-clients.unknown') : value.toLocaleString(locale);
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('api-clients.table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('api-clients.label.client')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('api-clients.label.status')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('api-clients.label.keys')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('api-clients.label.endpoints')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('api-clients.label.added')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map(({ merchant, activeKeys, endpoints }) => (
            <tr key={merchant.merchantId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                  href={`/api-clients/${merchant.merchantId}`}
                >
                  {merchant.name}
                </a>
              </td>
              <td className={CARD_TABLE.corner}>
                <Badge tone={merchant.state === 'active' ? 'success' : 'attention'}>
                  {t(`merchants.state.${merchant.state}`)}
                </Badge>
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('api-clients.label.keys')}
              >
                {count(activeKeys)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('api-clients.label.endpoints')}
              >
                {count(endpoints)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('api-clients.label.added')}>
                {shortInstant(merchant.createdAt, locale, zone)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

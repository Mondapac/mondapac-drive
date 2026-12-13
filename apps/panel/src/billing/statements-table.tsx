import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { periodText, rangeText } from './labels.ts';
import type { StatementRow } from './types.ts';

/**
 * The statement list: one row per merchant and period, newest period first. The period opens the
 * statement; totals are in the statement's own currency, and a checkout total that is not the
 * delivery fee total is flagged in words, not only by colour.
 */
export async function StatementsTable({
  statements,
  merchants,
  emptyBody,
}: {
  readonly statements: readonly StatementRow[];
  readonly merchants: ReadonlyMap<string, string>;
  readonly emptyBody: string;
}) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (statements.length === 0) {
    return <EmptyState icon="file-text" title={t('empty.title')} body={emptyBody} />;
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.statement')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.status')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.lines')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.net')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.gross')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.checkout')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.prepared')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {statements.map((row) => {
            const money = (amount: string) =>
              formatMoney({ amount, currency: row.currency }, locale);
            const apart = row.checkoutTotal !== '0' && row.checkoutTotal !== row.gross;
            return (
              <tr key={row.id} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <a
                    className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                    href={`/billing/statements/${row.id}`}
                  >
                    {periodText(row.period, row.periodStart, locale, (values) =>
                      t('period.week-of', values),
                    )}
                  </a>
                  <div className="text-xs text-fg-muted">
                    {rangeText(row.periodStart, row.periodEnd, locale)}
                    {' · '}
                    {merchants.get(row.merchantId) ?? shortId(row.merchantId)}
                  </div>
                </td>
                <td className={CARD_TABLE.corner}>
                  <Badge tone={row.status === 'issued' ? 'success' : 'neutral'}>
                    {t(`status.${row.status}`)}
                  </Badge>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('label.lines')}
                >
                  {row.lineCount}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('label.net')}
                >
                  {money(row.net)}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('label.gross')}
                >
                  <span className="font-medium">{money(row.gross)}</span>
                  <div className="text-xs text-fg-muted">
                    {t('tax-inside', { tax: money(row.tax) })}
                  </div>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('label.checkout')}
                >
                  {money(row.checkoutTotal)}
                  {apart ? (
                    <div>
                      <Badge tone="attention">{t('differs')}</Badge>
                    </div>
                  ) : null}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.prepared')}>
                  <span className="tabular-nums">
                    {row.issuedAt === null
                      ? shortInstant(row.preparedAt, locale, zone)
                      : t('issued-on', { when: shortInstant(row.issuedAt, locale, zone) })}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

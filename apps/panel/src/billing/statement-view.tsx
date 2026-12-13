import { Badge, CARD_TABLE, EmptyState, StatCard, StatGrid } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import type { LineRow, Mismatch, StatementDetail } from './types.ts';

/** The most mismatches the detail lists; the rest are in the lines and the CSV. */
export const MISMATCHES_SHOWN = 200;

const label = (t: Awaited<ReturnType<typeof getTranslations>>, kind: string): string =>
  t.has(`kind.${kind}`) ? t(`kind.${kind}`) : kind;

/** Net, tax, gross, what the customers paid at checkout, and the difference between the two. */
export async function StatementTotals({ detail }: { readonly detail: StatementDetail }) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const money = (amount: string) => formatMoney({ amount, currency: detail.currency }, locale);
  const apart = detail.reconciliation.difference !== '0';
  return (
    <StatGrid label={t('totals.label')}>
      <StatCard
        icon="wallet"
        label={t('label.net')}
        value={money(detail.net)}
        scope={t('totals.net-scope', { tax: detail.taxLabel })}
      />
      <StatCard
        icon="file-text"
        label={detail.taxLabel}
        value={money(detail.tax)}
        scope={t('totals.tax-scope', { tax: detail.taxLabel })}
      />
      <StatCard
        icon="wallet"
        label={t('label.gross')}
        value={money(detail.gross)}
        scope={t('totals.gross-scope', { tax: detail.taxLabel })}
      />
      <StatCard
        icon="package"
        label={t('label.checkout')}
        value={money(detail.checkoutTotal)}
        scope={t('totals.checkout-scope', { count: detail.reconciliation.reportedCount })}
      />
      <StatCard
        icon="alert-triangle"
        label={t('label.difference')}
        value={money(detail.reconciliation.difference)}
        scope={apart ? t('totals.difference-apart') : t('totals.difference-match')}
        tone={apart ? 'attention' : 'neutral'}
      />
    </StatGrid>
  );
}

/** The tax lines: one row per kind of line (fees, cancellation fees, credits). */
export async function TaxLinesTable({ detail }: { readonly detail: StatementDetail }) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const money = (amount: string) => formatMoney({ amount, currency: detail.currency }, locale);
  if (detail.gstLines.length === 0)
    return <p className="text-sm text-fg-muted">{t('tax.empty')}</p>;
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('tax.caption', { tax: detail.taxLabel })}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('tax.kind')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.lines')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.net')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {detail.taxLabel}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.gross')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {detail.gstLines.map((line) => (
            <tr key={line.kind} className={CARD_TABLE.row}>
              <th scope="row" className={`${CARD_TABLE.cell} font-medium`}>
                {label(t, line.kind)}
              </th>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.lines')}
              >
                {line.count}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.net')}
              >
                {money(line.net)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={detail.taxLabel}
              >
                {money(line.tax)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.gross')}
              >
                {money(line.gross)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MismatchRows({
  mismatches,
  currency,
  locale,
  linkLabel,
  labels,
}: {
  readonly mismatches: readonly Mismatch[];
  readonly currency: string;
  readonly locale: string;
  readonly linkLabel: (mismatch: Mismatch) => string;
  readonly labels: { readonly fee: string; readonly checkout: string; readonly difference: string };
}) {
  const money = (amount: string | null) =>
    amount === null ? '-' : formatMoney({ amount, currency }, locale);
  return (
    <>
      {mismatches.map((mismatch) => (
        <tr key={mismatch.deliveryId} className={CARD_TABLE.row}>
          <td className={CARD_TABLE.cell}>
            <a
              className="inline-flex min-h-12 items-center break-all font-semibold text-link underline"
              href={`/deliveries/${mismatch.deliveryId}`}
            >
              {linkLabel(mismatch)}
            </a>
          </td>
          <td className={`${CARD_TABLE.labelled} text-end tabular-nums`} data-label={labels.fee}>
            {money(mismatch.amount)}
          </td>
          <td
            className={`${CARD_TABLE.labelled} text-end tabular-nums`}
            data-label={labels.checkout}
          >
            {money(mismatch.checkoutFee)}
          </td>
          <td
            className={`${CARD_TABLE.labelled} text-end tabular-nums`}
            data-label={labels.difference}
          >
            {money(mismatch.difference)}
          </td>
        </tr>
      ))}
    </>
  );
}

/**
 * Drive's fees against what the marketplace charged customers at checkout: how many deliveries
 * reported a checkout fee, the difference, and the deliveries that differ (links to each).
 */
export async function ReconciliationView({ detail }: { readonly detail: StatementDetail }) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const { reconciliation } = detail;
  const shown = reconciliation.mismatches.slice(0, MISMATCHES_SHOWN);
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium">{t('recon.reported')}</dt>
          <dd className="tabular-nums text-fg-muted">{reconciliation.reportedCount}</dd>
        </div>
        <div>
          <dt className="font-medium">{t('recon.unreported')}</dt>
          <dd className="tabular-nums text-fg-muted">
            {reconciliation.unreportedCount}
            <span className="block text-xs">{t('recon.unreported-help')}</span>
          </dd>
        </div>
      </dl>
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('recon.none')}</p>
      ) : (
        <>
          <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('recon.caption')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {t('label.delivery')}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">
                    {t('recon.fee')}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">
                    {t('label.checkout')}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end font-medium">
                    {t('label.difference')}
                  </th>
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                <MismatchRows
                  mismatches={shown}
                  currency={detail.currency}
                  locale={locale}
                  labels={{
                    fee: t('recon.fee'),
                    checkout: t('label.checkout'),
                    difference: t('label.difference'),
                  }}
                  linkLabel={(mismatch) =>
                    mismatch.deliveryNumber === null
                      ? mismatch.externalReference
                      : `#${mismatch.deliveryNumber}`
                  }
                />
              </tbody>
            </table>
          </div>
          {reconciliation.mismatches.length >= MISMATCHES_SHOWN ? (
            <p className="text-sm text-fg-muted">{t('recon.more', { count: MISMATCHES_SHOWN })}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Credit notes on the statement and how many were cut down to the delivery's fee. */
export async function CreditsSummary({ detail }: { readonly detail: StatementDetail }) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const { credits } = detail;
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <div>
        <dt className="font-medium">{t('credits.count')}</dt>
        <dd className="tabular-nums text-fg-muted">{credits.count}</dd>
      </div>
      <div>
        <dt className="font-medium">{t('credits.total')}</dt>
        <dd className="tabular-nums text-fg-muted">
          {formatMoney({ amount: credits.total, currency: detail.currency }, locale)}
        </dd>
      </div>
      <div>
        <dt className="font-medium">{t('credits.capped')}</dt>
        <dd className="tabular-nums text-fg-muted">
          {credits.capped}
          {credits.capped > 0 ? (
            <span className="block text-xs">{t('credits.capped-help')}</span>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}

/** One page of the statement's fee lines; a credit is negative, a capped credit is marked. */
export async function LinesTable({
  lines,
  currency,
  taxLabel,
}: {
  readonly lines: readonly LineRow[];
  readonly currency: string;
  readonly taxLabel: string;
}) {
  const t = await getTranslations('billing');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (lines.length === 0) {
    return (
      <EmptyState icon="file-text" title={t('lines.empty-title')} body={t('lines.empty-body')} />
    );
  }
  const money = (amount: string | null) =>
    amount === null ? '-' : formatMoney({ amount, currency }, locale);
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('lines.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.delivery')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('lines.seller')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('tax.kind')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.net')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {taxLabel}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.gross')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.checkout')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {lines.map((line) => (
            <tr key={line.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-all font-semibold text-link underline"
                  href={`/deliveries/${line.deliveryId}`}
                >
                  {line.deliveryNumber === null
                    ? line.externalReference
                    : `#${line.deliveryNumber}`}
                </a>
                <div className="text-xs tabular-nums text-fg-muted">
                  {shortInstant(line.occurredAt, locale, zone)}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('lines.seller')}>
                <span className="break-words">{line.sellerName}</span>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('tax.kind')}>
                {label(t, line.kind)}
                {line.capped ? (
                  <div>
                    <Badge tone="attention">{t('lines.capped')}</Badge>
                  </div>
                ) : null}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.net')}
              >
                {money(line.net)}
              </td>
              <td className={`${CARD_TABLE.labelled} text-end tabular-nums`} data-label={taxLabel}>
                {money(line.tax)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.gross')}
              >
                {money(line.amount)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.checkout')}
              >
                {line.checkoutFee === null ? (
                  <span className="text-fg-muted">{t('lines.not-reported')}</span>
                ) : (
                  <>
                    {money(line.checkoutFee)}
                    {line.difference !== null && line.difference !== '0' ? (
                      <div className="text-xs text-fg-muted">
                        {t('lines.apart', { amount: money(line.difference) })}
                      </div>
                    ) : null}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

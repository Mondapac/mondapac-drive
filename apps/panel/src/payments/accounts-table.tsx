import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { shortId } from '../shared/short-id.ts';
import type { PaymentAccountRow } from './types.ts';

/** One row per payment account; held ones carry the reason, rules-in-shadow a muted note. */
export async function AccountsTable({
  rows,
  merchants,
  held,
}: {
  readonly rows: readonly PaymentAccountRow[];
  readonly merchants: ReadonlyMap<string, string>;
  /** The list shows held accounts only. */
  readonly held: boolean;
}) {
  const t = await getTranslations('payments');
  if (rows.length === 0) {
    return (
      <EmptyState
        icon="wallet"
        title={t(held ? 'list.empty-held-title' : 'list.empty-title')}
        body={t(held ? 'list.empty-held-body' : 'list.empty-body')}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('list.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['merchant', 'status', 'terms', 'gateway', 'method'] as const).map((id) => (
              <th key={id} scope="col" className="px-4 py-3 text-start font-medium">
                {t(`label.${id}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((account) => (
            <tr key={account.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                  href={`/billing/accounts/${account.merchantId}`}
                >
                  {merchants.get(account.merchantId) ?? shortId(account.merchantId)}
                </a>
              </td>
              <td className={CARD_TABLE.corner}>
                {account.held ? (
                  <>
                    <Badge tone="critical">{t('hold.held')}</Badge>
                    <div className="text-xs text-fg-muted">
                      {account.manualHold === 'hold'
                        ? t('hold.by-admin')
                        : account.ruleHold === null
                          ? null
                          : t(`hold.reason.${account.ruleHold}`)}
                    </div>
                  </>
                ) : (
                  <>
                    <Badge tone="success">{t('hold.open')}</Badge>
                    {account.ruleHold === null ? null : (
                      <div className="text-xs text-fg-muted">
                        {t(account.manualHold === 'release' ? 'hold.released' : 'hold.would', {
                          reason: t(`hold.reason.${account.ruleHold}`),
                        })}
                      </div>
                    )}
                  </>
                )}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.terms')}>
                {t(`terms.${account.terms}`)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.gateway')}>
                {t(`gateway.${account.gateway}`)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.method')}>
                {account.defaultMethodId === null ? (
                  <span className="text-fg-muted">{t('list.no-method')}</span>
                ) : (
                  t('list.method-saved')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

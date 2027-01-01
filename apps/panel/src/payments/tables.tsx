import { Badge, CARD_TABLE, type BadgeTone } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { DecisionButton } from './decision-buttons.tsx';
import { RefundButton } from './money-actions.tsx';
import type {
  ApprovalRow,
  ApprovalStatus,
  ChargeRow,
  ChargeStatus,
  WalletEntryRow,
} from './types.ts';

export const CHARGE_TONE: Readonly<Record<ChargeStatus, BadgeTone>> = {
  scheduled: 'neutral',
  sending: 'neutral',
  processing: 'attention',
  succeeded: 'success',
  failed: 'critical',
  cancelled: 'neutral',
  shadow: 'neutral',
};

const APPROVAL_TONE: Readonly<Record<ApprovalStatus, BadgeTone>> = {
  pending: 'attention',
  approved: 'success',
  rejected: 'critical',
  withdrawn: 'neutral',
};

const TABLE = 'relative overflow-x-auto rounded-lg border border-line bg-surface';
const TH = 'px-4 py-3 text-start font-medium';
const NUM = 'text-end tabular-nums';

export async function ChargesTable({
  charges,
  canRefund,
  csrfToken,
}: {
  readonly charges: readonly ChargeRow[];
  readonly canRefund: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('payments');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (charges.length === 0) return <p className="text-sm text-fg-muted">{t('charge.none')}</p>;
  return (
    <div className={TABLE}>
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('charge.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('charge.for')}
            </th>
            <th scope="col" className={TH}>
              {t('label.state')}
            </th>
            <th scope="col" className={`${TH} text-end`}>
              {t('charge.amount')}
            </th>
            <th scope="col" className={TH}>
              {t('charge.how')}
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">{t('label.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {charges.map((charge) => {
            const money = (amount: string) =>
              formatMoney({ amount, currency: charge.currency }, locale);
            const refundable =
              canRefund &&
              charge.via === 'gateway' &&
              charge.status === 'succeeded' &&
              BigInt(charge.refunded) < BigInt(charge.amount);
            return (
              <tr key={charge.id} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  {charge.statementId === null ? (
                    <span className="font-medium">{t(`charge.purpose.${charge.purpose}`)}</span>
                  ) : (
                    <a
                      className="inline-flex min-h-12 items-center font-semibold text-link underline"
                      href={`/billing/statements/${charge.statementId}`}
                    >
                      {t(`charge.purpose.${charge.purpose}`)}
                    </a>
                  )}
                  <div className="text-xs text-fg-muted">
                    {shortInstant(charge.createdAt, locale, zone)}
                  </div>
                </td>
                <td className={CARD_TABLE.corner}>
                  <Badge tone={CHARGE_TONE[charge.status]}>
                    {t(`charge.status.${charge.status}`)}
                  </Badge>
                  {charge.overpaid ? (
                    <div>
                      <Badge tone="critical">{t('charge.overpaid')}</Badge>
                    </div>
                  ) : null}
                  {charge.failureCode === null ? null : (
                    <div className="text-xs text-fg-muted">
                      <code dir="ltr">{charge.failureCode}</code>
                    </div>
                  )}
                  {charge.nextAttemptAt === null ? null : (
                    <div className="text-xs text-fg-muted">
                      {t('charge.next', {
                        when: shortInstant(charge.nextAttemptAt, locale, zone),
                      })}
                    </div>
                  )}
                </td>
                <td className={`${CARD_TABLE.labelled} ${NUM}`} data-label={t('charge.amount')}>
                  {money(charge.amount)}
                  {charge.refunded === '0' ? null : (
                    <div className="text-xs text-fg-muted">
                      {t('charge.refunded', { amount: money(charge.refunded) })}
                    </div>
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('charge.how')}>
                  {charge.via === 'gateway' && charge.gateway !== null
                    ? t(`gateway.${charge.gateway}`)
                    : t(`charge.via.${charge.via}`)}
                  {charge.reference === null ? null : (
                    <div className="break-words text-xs text-fg-muted">{charge.reference}</div>
                  )}
                </td>
                <td className={`${CARD_TABLE.labelled} text-end`} data-label="">
                  {refundable ? <RefundButton charge={charge} csrfToken={csrfToken} /> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export async function WalletTable({ entries }: { readonly entries: readonly WalletEntryRow[] }) {
  const t = await getTranslations('payments');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (entries.length === 0) return <p className="text-sm text-fg-muted">{t('wallet.none')}</p>;
  return (
    <div className={TABLE}>
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('wallet.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('wallet.what')}
            </th>
            <th scope="col" className={TH}>
              {t('wallet.when')}
            </th>
            <th scope="col" className={`${TH} text-end`}>
              {t('charge.amount')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {entries.map((entry) => (
            <tr key={entry.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>{t(`wallet.kind.${entry.kind}`)}</td>
              <td className={CARD_TABLE.labelled} data-label={t('wallet.when')}>
                {shortInstant(entry.occurredAt, locale, zone)}
              </td>
              <td className={`${CARD_TABLE.corner} ${NUM}`}>
                {formatMoney({ amount: entry.amount, currency: entry.currency }, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The two-admin requests: the asker may withdraw a pending one, another admin decides it. */
export async function ApprovalsTable({
  approvals,
  merchants,
  accountId,
  canDecide,
  currency,
  csrfToken,
}: {
  readonly approvals: readonly ApprovalRow[];
  /** Names for a merchant column; null on a page about one merchant. */
  readonly merchants: ReadonlyMap<string, string> | null;
  /** The signed-in admin. */
  readonly accountId: string;
  readonly canDecide: boolean;
  /** The currency of a payload without its own (account terms). */
  readonly currency: string | null;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('payments');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (approvals.length === 0) return <p className="text-sm text-fg-muted">{t('approval.none')}</p>;
  const what = (row: ApprovalRow): string => {
    const p = row.payload;
    const code = typeof p['currency'] === 'string' ? p['currency'] : currency;
    const money = (value: unknown) =>
      code === null ? '-' : formatMoney({ amount: String(value), currency: code }, locale);
    if (row.kind === 'refund') return t('approval.what.refund', { amount: money(p['amount']) });
    if (row.kind === 'mark-paid') {
      return t('approval.what.mark-paid', {
        amount: money(p['amount']),
        reference: String(p['reference']),
      });
    }
    return t(code === null ? 'approval.what.terms-no-limit' : 'approval.what.terms', {
      terms: t(`terms.${String(p['terms'])}`),
      days: Number(p['termsDays']),
      limit: money(p['creditLimit']),
      auto: t(p['autoCharge'] === true ? 'approval.on' : 'approval.off'),
      gateway: t(`gateway.${String(p['gateway'])}`),
    });
  };
  const who = (id: string | null) => t(id === accountId ? 'approval.you' : 'approval.other');
  return (
    <div className={TABLE}>
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('approval.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('approval.request')}
            </th>
            <th scope="col" className={TH}>
              {t('label.state')}
            </th>
            <th scope="col" className={TH}>
              {t('reason')}
            </th>
            <th scope="col" className={TH}>
              {t('approval.asked')}
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">{t('label.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {approvals.map((row) => {
            const merchant =
              merchants === null
                ? null
                : (merchants.get(row.merchantId) ?? shortId(row.merchantId));
            const subject = [t(`approval.kind.${row.kind}`), merchant]
              .filter((part) => part !== null)
              .join(', ');
            const mine = row.requestedBy === accountId;
            const open = row.status === 'pending' && canDecide;
            return (
              <tr key={row.id} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <span className="font-semibold">{t(`approval.kind.${row.kind}`)}</span>
                  {merchant === null ? null : (
                    <div>
                      <a
                        className="inline-flex min-h-12 items-center text-link underline"
                        href={`/billing/accounts/${row.merchantId}`}
                      >
                        {merchant}
                      </a>
                    </div>
                  )}
                  <div className="text-fg-muted">{what(row)}</div>
                </td>
                <td className={CARD_TABLE.corner}>
                  <Badge tone={APPROVAL_TONE[row.status]}>
                    {t(`approval.status.${row.status}`)}
                  </Badge>
                  {row.decidedAt === null ? null : (
                    <div className="text-xs text-fg-muted">
                      {who(row.decidedBy)}, {shortInstant(row.decidedAt, locale, zone)}
                    </div>
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('reason')}>
                  <span className="break-words">{row.reason}</span>
                  {row.decisionNote === null ? null : (
                    <div className="break-words text-xs text-fg-muted">{row.decisionNote}</div>
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('approval.asked')}>
                  {who(row.requestedBy)}
                  <div className="text-xs text-fg-muted">
                    {shortInstant(row.requestedAt, locale, zone)}
                  </div>
                </td>
                <td className={`${CARD_TABLE.labelled} text-end`} data-label="">
                  {!open ? null : mine ? (
                    <DecisionButton
                      approvalId={row.id}
                      decision="withdraw"
                      subject={subject}
                      csrfToken={csrfToken}
                    />
                  ) : (
                    <div className="flex flex-wrap justify-end gap-2 xl:flex-nowrap">
                      <DecisionButton
                        approvalId={row.id}
                        decision="approve"
                        subject={subject}
                        csrfToken={csrfToken}
                      />
                      <DecisionButton
                        approvalId={row.id}
                        decision="reject"
                        subject={subject}
                        csrfToken={csrfToken}
                      />
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Pending requests first; within each the API's order (newest first) stays. */
export function pendingFirst(rows: readonly ApprovalRow[]): readonly ApprovalRow[] {
  return [
    ...rows.filter((row) => row.status === 'pending'),
    ...rows.filter((row) => row.status !== 'pending'),
  ];
}

import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import { formatMoney } from '../ops/money.ts';
import { rowName } from '../ops/row-name.ts';
import { shortInstant } from '../shared/format.ts';
import { ReassignReferralButton } from './agent-forms.tsx';
import { StatusBadge } from './badges.tsx';
import { formatDay, formatMonth } from './days.ts';
import { percentText } from './rate.ts';
import {
  UUID,
  type CommissionLine,
  type RateChange,
  type Referral,
  type StatementSummary,
} from './types.ts';

const TH = 'px-4 py-3 font-medium';

/** A day ("2026-12-01") or an instant from the API, in the locale. */
export function dayOrInstant(value: string, locale: string, timeZone: string): string {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value)
    ? formatDay(value, locale)
    : shortInstant(value, locale, timeZone);
}

/**
 * The rate history, newest start first, with changes that start later marked so. `now` is the
 * page's read time; `names` gives admins' names by account id where the session may read them.
 */
export async function RateHistory({
  history,
  now,
  names,
}: {
  readonly history: readonly RateChange[];
  readonly now: Date;
  readonly names: ReadonlyMap<string, string>;
}) {
  const t = await getTranslations('agents');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (history.length === 0) return <p className="text-fg-muted">{t('rate.history.empty')}</p>;
  const rows = [...history].reverse();
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('rate.history.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('label.rate')}
            </th>
            <th scope="col" className={TH}>
              {t('label.from')}
            </th>
            <th scope="col" className={TH}>
              {t('label.set-by')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((row) => {
            const later = Date.parse(row.effectiveFrom) > now.getTime();
            return (
              <tr key={`${row.effectiveFrom}-${row.setAt}`} className={CARD_TABLE.row}>
                <td className={`${CARD_TABLE.cell} tabular-nums font-medium`}>
                  {t('rate.value', { rate: percentText(row.rateBps) })}
                  {later ? (
                    <div className="text-xs font-normal text-fg-muted">
                      {t('rate.history.later')}
                    </div>
                  ) : null}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.from')}>
                  {dayOrInstant(row.effectiveFrom, locale, timeZone)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.set-by')}>
                  {row.setBy === null
                    ? t('rate.history.at-join')
                    : t('rate.history.set-by', {
                        when: shortInstant(row.setAt, locale, timeZone),
                        who: names.get(row.setBy) ?? t('rate.history.an-admin'),
                      })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Why a payment attempt failed, in words; null when there is no error. */
export function PayoutError({ code }: { readonly code: string | null }) {
  const t = useTranslations('agents');
  if (code === null) return null;
  const key = `payout-error.${code}`;
  const text = t.has(key)
    ? t(key)
    : code.startsWith('stripe.')
      ? t('payout-error.stripe', { code: code.slice('stripe.'.length) })
      : t('payout-error.unknown');
  return (
    <div className="break-words text-xs text-critical" role="status">
      {text}
    </div>
  );
}

/**
 * Drivers an agent recruited, active first: progress toward qualifying, status, when they
 * qualified and when the commission window ends; reassign and end for referral managers.
 */
export async function DriversTable({
  referrals,
  otherAgents,
  canManage,
  csrfToken,
}: {
  readonly referrals: readonly Referral[];
  /** Agents a driver may move to (active, not this one); empty in the portal. */
  readonly otherAgents: readonly { readonly agentId: string; readonly name: string }[];
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (referrals.length === 0) {
    return (
      <EmptyState
        icon="users"
        title={t('agents.referrals.empty.title')}
        body={t('agents.referrals.empty.body')}
        size="compact"
      />
    );
  }
  const dash = '-';
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('agents.referrals.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('agents.label.driver')}
            </th>
            <th scope="col" className={TH}>
              {t('agents.label.deliveries')}
            </th>
            <th scope="col" className={TH}>
              {t('agents.label.status')}
            </th>
            <th scope="col" className={TH}>
              {t('agents.label.qualified')}
            </th>
            <th scope="col" className={TH}>
              {t('agents.label.window-ends')}
            </th>
            {canManage ? (
              <th scope="col" className={TH}>
                <span className="sr-only">{t('agents.label.actions')}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {referrals.map((referral) => {
            const driver = referral.courierId;
            return (
              <tr key={referral.referralId} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <span className="break-all font-medium">{driver}</span>
                  <div className="text-xs text-fg-muted">
                    {t(`agents.referrals.source-${referral.source}`)}
                  </div>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} tabular-nums`}
                  data-label={t('agents.label.deliveries')}
                >
                  {t('agents.referrals.progress', {
                    done: referral.deliveries,
                    needed: referral.qualifyingDeliveries,
                  })}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('agents.label.status')}>
                  <StatusBadge kind="referral" status={referral.status} />
                  {referral.endedAt === null ? null : (
                    <div className="text-xs text-fg-muted">
                      {t(`agents.referrals.ended-${referral.endReason ?? 'ended'}`, {
                        when: dayOrInstant(referral.endedAt, locale, timeZone),
                      })}
                    </div>
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('agents.label.qualified')}>
                  {referral.qualifiedAt === null
                    ? dash
                    : dayOrInstant(referral.qualifiedAt, locale, timeZone)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('agents.label.window-ends')}>
                  {referral.commissionEndsAt === null
                    ? dash
                    : dayOrInstant(referral.commissionEndsAt, locale, timeZone)}
                </td>
                {canManage ? (
                  <td className={CARD_TABLE.labelled} data-label={t('agents.label.actions')}>
                    {referral.endedAt === null ? (
                      <div className="flex flex-wrap gap-2">
                        <ReassignReferralButton
                          referralId={referral.referralId}
                          driverLabel={driver}
                          agents={otherAgents}
                          csrfToken={csrfToken}
                        />
                        <ActionButton
                          label={t('agents.referral.end.button')}
                          name={rowName(t, t('agents.referral.end.button'), driver)}
                          path={`agents/admin/referrals/${referral.referralId}/end`}
                          csrfToken={csrfToken}
                          done={t('agents.referral.end.done')}
                          confirm={{
                            title: t('agents.referral.end.title', { driver }),
                            body: t('agents.referral.end.body'),
                            action: t('agents.referral.end.button'),
                            keep: t('agents.keep'),
                          }}
                          errorScope="agents"
                        />
                      </div>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Statements, newest first: the month, its total and lines, status; for settlers approve
 * (accrued, which pays at once) and retry payment (approved, when the transfer failed). `href` gives a statement's own page.
 */
export async function StatementsTable({
  statements,
  href,
  canSettle,
  csrfToken,
  agentNames,
  emptySize = 'compact',
}: {
  readonly statements: readonly StatementSummary[];
  /** `card` when the table sits right under the page's h1, `compact` under a section's h2. */
  readonly emptySize?: 'card' | 'compact';
  /** Agent names by agent id: given on the all-agents list, where the column shows. */
  readonly agentNames?: ReadonlyMap<string, string>;
  readonly href: (statementId: string) => string;
  readonly canSettle: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  if (statements.length === 0) {
    return (
      <EmptyState
        icon="file-text"
        title={t('agents.statements.empty.title')}
        body={t('agents.statements.empty.body')}
        size={emptySize}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('agents.statements.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('agents.label.period')}
            </th>
            {agentNames === undefined ? null : (
              <th scope="col" className={TH}>
                {t('agents.label.agent')}
              </th>
            )}
            <th scope="col" className={TH}>
              {t('agents.label.commission')}
            </th>
            <th scope="col" className={TH}>
              {t('agents.label.status')}
            </th>
            {canSettle ? (
              <th scope="col" className={TH}>
                <span className="sr-only">{t('agents.label.actions')}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {statements.map((statement) => {
            const period = formatMonth(statement.period, locale);
            return (
              <tr key={statement.statementId} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  {UUID.test(statement.statementId) ? (
                    <a
                      className="inline-flex min-h-12 items-center font-medium text-link underline"
                      href={href(statement.statementId.toLowerCase())}
                    >
                      {period}
                    </a>
                  ) : (
                    <span className="font-medium">{period}</span>
                  )}
                  <div className="text-xs text-fg-muted">
                    {t('agents.statements.lines', { count: statement.lineCount })}
                  </div>
                </td>
                {agentNames === undefined ? null : (
                  <td className={CARD_TABLE.labelled} data-label={t('agents.label.agent')}>
                    {UUID.test(statement.agentId) ? (
                      <a
                        className="inline-flex min-h-12 items-center break-words text-link underline"
                        href={`/agents/${statement.agentId.toLowerCase()}`}
                      >
                        {agentNames.get(statement.agentId) ?? t('agents.threads.unknown-agent')}
                      </a>
                    ) : (
                      (agentNames.get(statement.agentId) ?? t('agents.threads.unknown-agent'))
                    )}
                  </td>
                )}
                <td
                  className={`${CARD_TABLE.labelled} tabular-nums`}
                  data-label={t('agents.label.commission')}
                >
                  {formatMoney(statement.total, locale)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('agents.label.status')}>
                  <StatusBadge kind="statement" status={statement.status} />
                  {statement.paymentReference === null ? null : (
                    <div className="break-all text-xs text-fg-muted">
                      {t('agents.statements.reference', { ref: statement.paymentReference })}
                    </div>
                  )}
                  <PayoutError code={statement.payoutError} />
                </td>
                {canSettle ? (
                  <td className={CARD_TABLE.labelled} data-label={t('agents.label.actions')}>
                    <StatementActions
                      statement={statement}
                      period={period}
                      amount={formatMoney(statement.total, locale)}
                      csrfToken={csrfToken}
                    />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Approve an accrued statement (it is paid at once), or try an approved one's payment again. */
export function StatementActions({
  statement,
  period,
  amount,
  csrfToken,
}: {
  readonly statement: StatementSummary;
  readonly period: string;
  readonly amount: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  if (statement.status === 'accrued') {
    return (
      <ActionButton
        label={t('agents.statement.approve.button')}
        name={rowName(t, t('agents.statement.approve.button'), period)}
        path={`agents/admin/statements/${statement.statementId}/approve`}
        csrfToken={csrfToken}
        done={t('agents.statement.approve.done')}
        confirm={{
          title: t('agents.statement.approve.title', { period }),
          body: t('agents.statement.approve.body', { amount }),
          action: t('agents.statement.approve.button'),
          keep: t('agents.keep'),
        }}
        variant="primary"
        errorScope="agents"
      />
    );
  }
  if (statement.status === 'approved') {
    return (
      <ActionButton
        label={t('agents.statement.retry.button')}
        name={rowName(t, t('agents.statement.retry.button'), period)}
        path={`agents/admin/statements/${statement.statementId}/pay`}
        csrfToken={csrfToken}
        done={t('agents.statement.retry.done')}
        errorScope="agents"
      />
    );
  }
  return null;
}

/** A statement's commission lines: delivery and driver, driver earning, rate, commission. */
export async function LinesTable({ lines }: { readonly lines: readonly CommissionLine[] }) {
  const t = await getTranslations('agents');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (lines.length === 0) return <p className="text-fg-muted">{t('lines.empty')}</p>;
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('lines.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={TH}>
              {t('label.delivery')}
            </th>
            <th scope="col" className={TH}>
              {t('label.when')}
            </th>
            <th scope="col" className={TH}>
              {t('label.driver-earning')}
            </th>
            <th scope="col" className={TH}>
              {t('label.rate')}
            </th>
            <th scope="col" className={TH}>
              {t('label.commission')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {lines.map((line) => (
            <tr key={line.lineId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <span className="break-all font-medium">{line.deliveryId}</span>
                <div className="break-all text-xs text-fg-muted">
                  {t('lines.driver', { id: line.courierId })}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.when')}>
                {shortInstant(line.occurredAt, locale, timeZone)}
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.driver-earning')}
              >
                {formatMoney(line.driverEarning, locale)}
              </td>
              <td className={`${CARD_TABLE.labelled} tabular-nums`} data-label={t('label.rate')}>
                {t('rate.value', { rate: percentText(line.rateBps) })}
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.commission')}
              >
                {formatMoney(line.commission, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

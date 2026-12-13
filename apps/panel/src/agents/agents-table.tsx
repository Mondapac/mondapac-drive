import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { StatusBadge } from './badges.tsx';
import { percentText } from './rate.ts';
import { shortId } from '../shared/short-id.ts';
import { UUID, type AgentSummary } from './types.ts';

/** The name an agent shows under: identity's name, else a short account id. */
export function agentName(agent: Pick<AgentSummary, 'displayName' | 'accountId'>): string {
  return agent.displayName ?? shortId(agent.accountId);
}

/** Agents: name and email, status, rate, recruited drivers, payout account and what accrued this month. */
export async function AgentsTable({ agents }: { readonly agents: readonly AgentSummary[] }) {
  const t = await getTranslations('agents');
  const locale = await getLocale();
  if (agents.length === 0) {
    return <EmptyState icon="users" title={t('list.empty.title')} body={t('list.empty.body')} />;
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('list.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.agent')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.status')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.rate')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.drivers')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.payout-account')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.accrued-month')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {agents.map((agent) => (
            <tr key={agent.agentId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                {UUID.test(agent.agentId) ? (
                  <a
                    className="inline-flex min-h-12 items-center break-words font-medium text-link underline"
                    href={`/agents/${agent.agentId.toLowerCase()}`}
                  >
                    {agentName(agent)}
                  </a>
                ) : (
                  <span className="font-medium">{agentName(agent)}</span>
                )}
                {agent.email === null ? null : (
                  <div className="break-all text-xs text-fg-muted">{agent.email}</div>
                )}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.status')}>
                <StatusBadge kind="agent" status={agent.status} />
              </td>
              <td className={`${CARD_TABLE.labelled} tabular-nums`} data-label={t('label.rate')}>
                {t('rate.value', { rate: percentText(agent.rateBps) })}
              </td>
              <td className={`${CARD_TABLE.labelled} tabular-nums`} data-label={t('label.drivers')}>
                {agent.referredDrivers}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.payout-account')}>
                <StatusBadge kind="payout" status={agent.payoutAccount} />
              </td>
              <td
                className={`${CARD_TABLE.labelled} tabular-nums`}
                data-label={t('label.accrued-month')}
              >
                {formatMoney(agent.accruedThisMonth, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

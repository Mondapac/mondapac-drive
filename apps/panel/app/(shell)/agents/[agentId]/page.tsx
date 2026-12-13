import { BackLink, Card, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import {
  AddReferralButton,
  SetRateButton,
  StartThreadButton,
} from '../../../../src/agents/agent-forms.tsx';
import {
  RateHistory,
  DriversTable,
  StatementsTable,
  dayOrInstant,
} from '../../../../src/agents/agent-sections.tsx';
import { agentName } from '../../../../src/agents/agents-table.tsx';
import { StatusBadge } from '../../../../src/agents/badges.tsx';
import { HubPage } from '../../../../src/agents/hub-page.tsx';
import { adminNames, allAgents, pathId } from '../../../../src/agents/reads.ts';
import { percentText } from '../../../../src/agents/rate.ts';
import { ThreadsTable } from '../../../../src/agents/threads-table.tsx';
import {
  AGENT_PERMISSION,
  type AgentDetail,
  type ConversationThread,
  type Page,
} from '../../../../src/agents/types.ts';
import { ActionButton } from '../../../../src/ops/action-button.tsx';
import { formatMoney } from '../../../../src/ops/money.ts';
import { formatInstant } from '../../../../src/shared/format.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.detail.title') };
}

/**
 * One agent: status and figures, the rate with its history, recruited drivers, statements and
 * conversations. Each command shows only to a holder of its key; the API checks again.
 */
export default async function AgentPage({ params }: { params: Promise<{ agentId: string }> }) {
  const id = pathId((await params).agentId);
  if (id === null) notFound();
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  return (
    <HubPage
      tab={null}
      needs={AGENT_PERMISSION.view}
      title={t('agents.detail.title')}
      render={async (session, keys) => {
        const canReply = keys.has(AGENT_PERMISSION.conversationReply);
        const canReferral = keys.has(AGENT_PERMISSION.referralManage);
        const [read, threads, agents, admins] = await Promise.all([
          serverGet<AgentDetail>(`agents/admin/agents/${id}`),
          canReply
            ? serverGet<Page<ConversationThread>>(`agents/admin/threads?agentId=${id}&limit=50`)
            : Promise.resolve(null),
          canReferral ? allAgents() : Promise.resolve(null),
          adminNames(keys),
        ]);
        if (read.kind === 'signed-out') redirect('/session-ended');
        if (read.kind === 'not-found') notFound();
        if (read.kind !== 'ok') {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        const agent = read.body;
        const name = agentName(agent);
        const now = new Date();
        const next = agent.rateHistory.find((row) => Date.parse(row.effectiveFrom) > now.getTime());
        const drivers = [...new Set(agent.referrals.map((row) => row.courierId))];
        const others = (agents ?? [])
          .filter((row) => row.agentId !== agent.agentId && row.status === 'active')
          .map((row) => ({ agentId: row.agentId, name: agentName(row) }));
        const names = new Map(admins);
        names.set(session.accountId, t('agents.you'));
        return (
          <div className="flex flex-col gap-6">
            <BackLink href="/agents" label={t('agents.detail.back')} />
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <h2 className="break-words text-xl font-semibold">{name}</h2>
                  {agent.email === null ? null : (
                    <p className="break-all text-fg-muted">{agent.email}</p>
                  )}
                  <div>
                    <StatusBadge kind="agent" status={agent.status} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {keys.has(AGENT_PERMISSION.rateSet) ? (
                    <SetRateButton agentId={agent.agentId} csrfToken={session.csrfToken} />
                  ) : null}
                  {canReply ? (
                    <StartThreadButton
                      path={`agents/admin/agents/${agent.agentId}/threads`}
                      drivers={drivers}
                      csrfToken={session.csrfToken}
                    />
                  ) : null}
                  {keys.has(AGENT_PERMISSION.manage) ? (
                    agent.status === 'active' ? (
                      <ActionButton
                        label={t('agents.suspend.button')}
                        path={`agents/admin/agents/${agent.agentId}/suspend`}
                        csrfToken={session.csrfToken}
                        done={t('agents.suspend.done', { name })}
                        confirm={{
                          title: t('agents.suspend.title', { name }),
                          body: t('agents.suspend.body'),
                          action: t('agents.suspend.button'),
                          keep: t('agents.keep'),
                        }}
                        errorScope="agents"
                      />
                    ) : (
                      <ActionButton
                        label={t('agents.reinstate.button')}
                        path={`agents/admin/agents/${agent.agentId}/reinstate`}
                        csrfToken={session.csrfToken}
                        done={t('agents.reinstate.done', { name })}
                        confirm={{
                          title: t('agents.reinstate.title', { name }),
                          body: t('agents.reinstate.body'),
                          action: t('agents.reinstate.button'),
                          keep: t('agents.keep'),
                        }}
                        errorScope="agents"
                      />
                    )
                  ) : null}
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.rate')}</dt>
                  <dd className="font-medium tabular-nums">
                    {t('agents.rate.value', { rate: percentText(agent.rateBps) })}
                  </dd>
                  {next === undefined ? null : (
                    <dd className="text-sm text-fg-muted">
                      {t('agents.rate.next', {
                        rate: percentText(next.rateBps),
                        when: dayOrInstant(next.effectiveFrom, locale, timeZone),
                      })}
                    </dd>
                  )}
                </div>
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.drivers')}</dt>
                  <dd className="font-medium tabular-nums">{agent.referredDrivers}</dd>
                </div>
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.referral-code')}</dt>
                  <dd className="font-mono font-medium" dir="ltr">
                    {agent.referralCode}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.payout-account')}</dt>
                  <dd>
                    <StatusBadge kind="payout" status={agent.payoutAccount} />
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.accrued-month')}</dt>
                  <dd className="font-medium tabular-nums">
                    {formatMoney(agent.accruedThisMonth, locale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.joined')}</dt>
                  <dd>{formatInstant(agent.joinedAt, locale, timeZone)}</dd>
                </div>
              </dl>
            </Card>
            <section className="flex flex-col gap-3" aria-labelledby="rate-heading">
              <h2 id="rate-heading" className="text-lg font-semibold">
                {t('agents.rate.history.title')}
              </h2>
              <RateHistory history={agent.rateHistory} now={now} names={names} />
            </section>
            <section className="flex flex-col gap-3" aria-labelledby="referrals-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="referrals-heading" className="text-lg font-semibold">
                  {t('agents.referrals.title')}
                </h2>
                {canReferral && agent.status === 'active' ? (
                  <AddReferralButton agentId={agent.agentId} csrfToken={session.csrfToken} />
                ) : null}
              </div>
              <DriversTable
                referrals={agent.referrals}
                otherAgents={others}
                canManage={canReferral}
                csrfToken={session.csrfToken}
              />
            </section>
            <section className="flex flex-col gap-3" aria-labelledby="statements-heading">
              <h2 id="statements-heading" className="text-lg font-semibold">
                {t('agents.statements.title')}
              </h2>
              <StatementsTable
                statements={agent.statements}
                href={(statementId) => `/agents/statements/${statementId}`}
                canSettle={keys.has(AGENT_PERMISSION.statementSettle)}
                csrfToken={session.csrfToken}
              />
            </section>
            {threads === null ? null : (
              <section className="flex flex-col gap-3" aria-labelledby="threads-heading">
                <h2 id="threads-heading" className="text-lg font-semibold">
                  {t('agents.threads.title')}
                </h2>
                {threads.kind === 'ok' ? (
                  <ThreadsTable threads={threads.body.items} base="/agents/inbox" />
                ) : (
                  <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
                )}
              </section>
            )}
          </div>
        );
      }}
    />
  );
}

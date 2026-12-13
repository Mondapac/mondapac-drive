import { BackLink, Card, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import {
  LinesTable,
  PayoutError,
  StatementActions,
} from '../../../../../src/agents/agent-sections.tsx';
import { StatusBadge } from '../../../../../src/agents/badges.tsx';
import { formatMonth } from '../../../../../src/agents/days.ts';
import { HubPage } from '../../../../../src/agents/hub-page.tsx';
import { pathId } from '../../../../../src/agents/reads.ts';
import { AGENT_PERMISSION, type StatementDetail } from '../../../../../src/agents/types.ts';
import { formatMoney } from '../../../../../src/ops/money.ts';
import { formatInstant } from '../../../../../src/shared/format.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('agents.statement.title') };
}

/** One statement: its month, total, status trail and commission lines. */
export default async function AgentStatementPage({
  params,
}: {
  params: Promise<{ statementId: string }>;
}) {
  const id = pathId((await params).statementId);
  if (id === null) notFound();
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  return (
    <HubPage
      tab={null}
      needs={AGENT_PERMISSION.view}
      title={t('agents.statement.title')}
      render={async (session, keys) => {
        const read = await serverGet<StatementDetail>(`agents/admin/statements/${id}`);
        if (read.kind === 'signed-out') redirect('/session-ended');
        if (read.kind === 'not-found') notFound();
        if (read.kind !== 'ok') {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        const statement = read.body;
        const period = formatMonth(statement.period, locale);
        return (
          <div className="flex flex-col gap-6">
            <BackLink
              href={`/agents/${pathId(statement.agentId) ?? ''}`}
              label={t('agents.statement.back')}
            />
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-sm text-fg-muted">{t('agents.label.period')}</dt>
                    <dd className="font-medium">{period}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-fg-muted">{t('agents.label.commission')}</dt>
                    <dd className="font-medium tabular-nums">
                      {formatMoney(statement.total, locale)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-fg-muted">{t('agents.label.status')}</dt>
                    <dd>
                      <StatusBadge kind="statement" status={statement.status} />
                      <PayoutError code={statement.payoutError} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-fg-muted">{t('agents.label.trail')}</dt>
                    <dd className="text-sm">
                      {t('agents.statement.created', {
                        when: formatInstant(statement.createdAt, locale, timeZone),
                      })}
                      {statement.approvedAt === null ? null : (
                        <div>
                          {t('agents.statement.approved', {
                            when: formatInstant(statement.approvedAt, locale, timeZone),
                          })}
                        </div>
                      )}
                      {statement.paidAt === null ? null : (
                        <div>
                          {t('agents.statement.paid', {
                            when: formatInstant(statement.paidAt, locale, timeZone),
                            ref: statement.paymentReference ?? '-',
                          })}
                        </div>
                      )}
                    </dd>
                  </div>
                </dl>
                {keys.has(AGENT_PERMISSION.statementSettle) ? (
                  <StatementActions
                    statement={statement}
                    period={period}
                    amount={formatMoney(statement.total, locale)}
                    csrfToken={session.csrfToken}
                  />
                ) : null}
              </div>
            </Card>
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-semibold">{t('agents.lines.title')}</h2>
              <LinesTable lines={statement.lines} />
            </section>
          </div>
        );
      }}
    />
  );
}

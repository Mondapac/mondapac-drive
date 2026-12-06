import { BackLink, Card, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { LinesTable } from '../../../../../src/agents/agent-sections.tsx';
import { StatusBadge } from '../../../../../src/agents/badges.tsx';
import { formatMonth } from '../../../../../src/agents/days.ts';
import { PortalPage } from '../../../../../src/agents/portal-page.tsx';
import { pathId } from '../../../../../src/agents/reads.ts';
import type { StatementDetail } from '../../../../../src/agents/types.ts';
import { formatMoney } from '../../../../../src/ops/money.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.statement.title') };
}

/** One of my statements with its commission lines. */
export default async function AgentStatementPage({
  params,
}: {
  params: Promise<{ statementId: string }>;
}) {
  const id = pathId((await params).statementId);
  if (id === null) notFound();
  const t = await getTranslations();
  const locale = await getLocale();
  return (
    <PortalPage
      activeId="statements"
      title={t('portal.statement.title')}
      render={async () => {
        const read = await serverGet<StatementDetail>(`agents/me/statements/${id}`);
        if (read.kind === 'signed-out') redirect('/agent/session-ended');
        if (read.kind === 'not-found') notFound();
        if (read.kind !== 'ok') {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        const statement = read.body;
        return (
          <div className="flex flex-col gap-6">
            <BackLink href="/agent/statements" label={t('portal.statement.back')} />
            <Card>
              <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-3">
                <div>
                  <dt className="text-sm text-fg-muted">{t('agents.label.period')}</dt>
                  <dd className="font-medium">{formatMonth(statement.period, locale)}</dd>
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
                  </dd>
                </div>
              </dl>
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

import { Banner, Card, LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { NoticeProvider } from '../ops/notice.tsx';
import { requireAgentSession, type AgentSession } from '../server/agent-session.ts';
import { serverGet } from '../server/server-fetch.ts';
import { AgentShell } from './agent-shell.tsx';
import { RedeemForm } from './portal-forms.tsx';
import type { MyAgent } from './types.ts';

/**
 * A portal page: the agent session gate, the agent's own record (`GET agents/me`), the shell and
 * the heading. An account that is not an agent yet (404) gets the redeem form instead of the
 * body; a suspended agent gets a notice and only the home page's figures.
 */
export async function PortalPage({
  activeId,
  title,
  intro,
  render,
}: {
  readonly activeId: string;
  readonly title: string;
  readonly intro?: string;
  readonly render: (session: AgentSession, me: MyAgent) => Promise<ReactNode>;
}) {
  const gate = await requireAgentSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const me = await serverGet<MyAgent>('agents/me');
  if (me.kind === 'signed-out') redirect('/agent/session-ended');
  let body: ReactNode;
  if (me.kind === 'not-found') {
    body = (
      <Card title={t('portal.redeem.title')}>
        <p className="mb-4 text-fg-secondary">{t('portal.redeem.body')}</p>
        <RedeemForm csrfToken={session.csrfToken} />
      </Card>
    );
  } else if (me.kind !== 'ok') {
    body = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  } else if (me.body.status === 'suspended' && activeId !== 'home') {
    body = <Banner tone="attention">{t('portal.suspended')}</Banner>;
  } else {
    body = (
      <>
        {me.body.status === 'suspended' ? (
          <div className="mb-4">
            <Banner tone="attention">{t('portal.suspended')}</Banner>
          </div>
        ) : null}
        {await render(session, me.body)}
      </>
    );
  }
  return (
    <AgentShell session={session} activeId={activeId} title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {intro === undefined ? null : <p className="text-fg-muted">{intro}</p>}
        </div>
        {body}
      </NoticeProvider>
    </AgentShell>
  );
}

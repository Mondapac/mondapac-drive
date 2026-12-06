import { LoadError, Tabs } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { NoAccess } from '../ops/no-access.tsx';
import { NoticeProvider } from '../ops/notice.tsx';
import { AdminShell } from '../server/admin-shell.tsx';
import { requireSession, type AdminSession } from '../server/session.ts';
import { AGENT_PERMISSION } from './types.ts';

export type HubTab = 'agents' | 'codes' | 'statements' | 'inbox';

/** The hub's tabs the session may open, in order; the API checks every read again. */
export function hubTabs(keys: ReadonlySet<string>): readonly HubTab[] {
  const tabs: HubTab[] = [];
  if (keys.has(AGENT_PERMISSION.view)) tabs.push('agents');
  if (keys.has(AGENT_PERMISSION.codesIssue)) tabs.push('codes');
  if (keys.has(AGENT_PERMISSION.view)) tabs.push('statements');
  if (keys.has(AGENT_PERMISSION.conversationReply)) tabs.push('inbox');
  return tabs;
}

const HREF: Readonly<Record<HubTab, string>> = {
  agents: '/agents',
  codes: '/agents/codes',
  statements: '/agents/statements',
  inbox: '/agents/inbox',
};

/**
 * A hub page for admins: the session gate, the shell, the page heading and the hub's tabs. The
 * body is drawn by `render` only when the session holds `needs`; otherwise the page says so.
 */
export async function HubPage({
  tab,
  needs,
  activeId = tab === 'inbox' ? 'agent-inbox' : 'agents',
  title,
  intro,
  actions,
  render,
}: {
  readonly tab: HubTab | null;
  readonly needs: string;
  readonly activeId?: string;
  readonly title: string;
  readonly intro?: string;
  readonly actions?: (session: AdminSession) => ReactNode;
  readonly render: (session: AdminSession, keys: ReadonlySet<string>) => Promise<ReactNode>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(needs)) {
    return (
      <AdminShell session={session} activeId={activeId} title={title}>
        <NoAccess scope="agents" />
      </AdminShell>
    );
  }
  const tabs = hubTabs(keys);
  const body = await render(session, keys);
  return (
    <AdminShell session={session} activeId={activeId} title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            {intro === undefined ? null : <p className="text-fg-muted">{intro}</p>}
          </div>
          {actions === undefined ? null : (
            <div className="flex flex-wrap gap-2">{actions(session)}</div>
          )}
        </div>
        {tab === null || tabs.length < 2 ? null : (
          <div className="mb-4">
            <Tabs
              label={t('agents.tabs.label')}
              activeId={tab}
              items={tabs.map((id) => ({ id, href: HREF[id], label: t(`agents.tabs.${id}`) }))}
            />
          </div>
        )}
        {body}
      </NoticeProvider>
    </AdminShell>
  );
}

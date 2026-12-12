import 'server-only';
import {
  AppShell,
  SIDEBAR_COOKIE,
  Sidebar,
  THEME_COOKIE,
  navTrail,
  Topbar,
  sidebarCollapsed,
  themeChoice,
} from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import type { AgentSession } from '../server/agent-session.ts';
import { AgentMenu } from './agent-menu.tsx';
import { agentNav } from './portal-nav.ts';

/** The agent portal's shell: the panel's layout with the portal's own nav and account menu. */
export async function AgentShell({
  session,
  activeId,
  title,
  children,
}: {
  readonly session: AgentSession;
  readonly activeId: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const t = await getTranslations();
  const jar = await cookies();
  const items = agentNav.items;
  return (
    <AppShell
      labels={{
        menu: t('nav.menu'),
        close: t('nav.close'),
        more: t('nav.more'),
        main: t('nav.main'),
        collapse: t('nav.collapse'),
        expand: t('nav.expand'),
        toasts: { region: t('toast.region'), close: t('toast.close') },
      }}
      collapsed={sidebarCollapsed(jar.get(SIDEBAR_COOKIE)?.value)}
      sidebar={
        <Sidebar
          panelName={t('portal.name')}
          items={items}
          activeId={activeId}
          label={(key) => t(key)}
        />
      }
      topbar={
        <Topbar
          pageTitle={title}
          trail={navTrail(items, activeId, title, (key) => t(key))}
          trailLabel={t('nav.breadcrumb')}
          actions={
            <AgentMenu
              name={session.displayName}
              email={session.email}
              theme={themeChoice(jar.get(THEME_COOKIE)?.value)}
              csrfToken={session.csrfToken}
            />
          }
        />
      }
    >
      {children}
    </AppShell>
  );
}

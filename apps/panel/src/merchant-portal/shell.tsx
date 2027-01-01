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
  type NavItem,
} from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { MerchantMenu } from './menu.tsx';
import type { MerchantSession } from './types.ts';

/** The merchant portal's shell: the panel's layout with the portal's own nav and menu. */
export async function MerchantShell({
  session,
  items,
  activeId,
  title,
  merchantName,
  children,
}: {
  readonly session: MerchantSession;
  readonly items: readonly NavItem[];
  readonly activeId: string;
  readonly title: string;
  readonly merchantName: string | null;
  readonly children: ReactNode;
}) {
  const t = await getTranslations();
  const jar = await cookies();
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
          panelName={merchantName ?? t('merchantPortal.name')}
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
            <MerchantMenu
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

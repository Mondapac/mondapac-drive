import 'server-only';
import {
  AppShell,
  NAV_OPEN_COOKIE,
  NavBadgeProvider,
  PaletteSearchButton,
  PanelTools,
  PinButton,
  SIDEBAR_COOKIE,
  ShortcutsButton,
  Sidebar,
  THEME_COOKIE,
  Topbar,
  buildSettingsMenuGroups,
  navOpenGroups,
  navTrail,
  panelToolsLabels,
  sidebarCollapsed,
  themeChoice,
  visibleNavItems,
  type Crumb,
  type SettingsMenu,
} from '@mondapac-drive/ui';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import { UserMenu } from '../auth/user-menu.tsx';
import { PanelHelpButton, PanelHelpPanel, PanelHelpProvider } from '../help/panel-help.tsx';
import { adminNav } from '../nav.ts';
import { COUNT_READS } from '../ops/home-counts.ts';
import { panelGoShortcuts, panelPaletteEntries } from '../palette.ts';
import { settingEntries, visibleSettings } from '../settings/settings-nav.ts';
import { AlertsMenu, type AlertRow } from '../shell/alerts-menu.tsx';
import { InboxBadges } from '../shell/inbox-badges.tsx';
import { inboxCounts } from '../shell/inbox-counts.ts';
import { panelHostFor } from './bff.ts';
import { panelConfig } from './config.ts';
import type { AdminSession } from './session.ts';

/** The alerts bell's rows: the Inbox lists that need someone now, in this order. */
const ALERT_SOURCES = [
  'deliveries-attention',
  'dead-webhooks',
  'payout-lines',
  'fleet-applicants',
  'fleet-documents',
  'safety-alerts',
] as const;
const CRITICAL_ALERTS = new Set<string>(['deliveries-attention', 'dead-webhooks', 'safety-alerts']);

/**
 * The panel shell around a signed-in page (package 72, the marketplace admin's shell): the
 * grouped sidebar with Inbox counts (Settings pinned to its footer, and its own menu under
 * Settings), and a top bar with the breadcrumb, pin star, help, keyboard shortcuts, the Ctrl+K
 * search, the alerts bell and the account menu. Pages keep calling it with `activeId` and
 * `title`; `trail` replaces the breadcrumb and `settingsLinkId` names the settings page shown.
 */
export async function AdminShell({
  session,
  activeId,
  title,
  trail,
  settingsLinkId,
  children,
}: {
  readonly session: AdminSession;
  readonly activeId: string;
  readonly title: string;
  /** The breadcrumb above the page when it is not the one the active menu item gives. */
  readonly trail?: readonly Crumb[];
  /** Id of the settings page being shown (the sidebar is the Settings menu under Settings). */
  readonly settingsLinkId?: string;
  readonly children: ReactNode;
}) {
  const t = await getTranslations();
  const settings: SettingsMenu | undefined =
    activeId === 'settings'
      ? {
          groups: buildSettingsMenuGroups(
            visibleSettings(session.permissionKeys),
            settingEntries,
            (key) => t(key),
          ),
          ...(settingsLinkId === undefined ? {} : { activeId: settingsLinkId }),
          backHref: '/',
          backLabel: t('settings.menu.back'),
          searchLabel: t('settings.menu.search'),
          emptyLabel: t('settings.menu.empty'),
          navLabel: t('settings.menu.label'),
        }
      : undefined;
  const jar = await cookies();
  const collapsed = sidebarCollapsed(jar.get(SIDEBAR_COOKIE)?.value);
  const openGroups = navOpenGroups(jar.get(NAV_OPEN_COOKIE)?.value);
  const items = visibleNavItems(adminNav, new Set(session.permissionKeys));
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  // Every time in the panel is in the Market's zone (PANEL_TIME_ZONE, handoff 61), so the
  // account menu names that zone, not the account's own.
  const zone = await getTimeZone();
  const entries = panelPaletteEntries(session.permissionKeys, (key) => t(key));
  const counts = await inboxCounts(session.accountId, session.permissionKeys, new Date());
  const alerts: AlertRow[] = ALERT_SOURCES.flatMap((source) => {
    const read = COUNT_READS.find((candidate) => candidate.id === source);
    const value = counts[source];
    if (read === undefined || value === undefined || read.href === null) return [];
    return [
      {
        id: source,
        icon: read.icon,
        label: t(`home-now.${source}.label`),
        count: value.hasMore ? Math.max(value.count, 100) : value.count,
        href: read.href,
        critical: CRITICAL_ALERTS.has(source),
      },
    ];
  });
  return (
    <PanelTools
      panel="admin"
      market={marketId}
      accountId={session.accountId}
      entries={entries}
      goShortcuts={panelGoShortcuts(entries, (key) => t(key))}
      labels={panelToolsLabels((key) => t.raw(key) as string)}
    >
      <PanelHelpProvider zone={zone}>
        <NavBadgeProvider>
          <InboxBadges counts={counts} />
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
            collapsed={collapsed}
            sidebar={
              <Sidebar
                panelName={t('panel.name')}
                items={items}
                groups={adminNav.groups}
                activeId={activeId}
                label={(key) => t(key)}
                openGroups={openGroups}
                settings={settings}
              />
            }
            topbar={
              <Topbar
                pageTitle={title}
                trail={trail ?? navTrail(items, activeId, title, (key) => t(key), adminNav.groups)}
                trailLabel={t('nav.breadcrumb')}
                hidePhoneTitle
                actions={
                  <>
                    <span className="hidden md:inline-flex">
                      <PinButton />
                    </span>
                    <PanelHelpButton />
                    <ShortcutsButton />
                    <PaletteSearchButton />
                    {alerts.length === 0 ? null : (
                      <AlertsMenu
                        rows={alerts}
                        labels={{
                          button: t('alerts.button'),
                          title: t('alerts.title'),
                          intro: t('alerts.intro'),
                          none: t('alerts.none'),
                        }}
                      />
                    )}
                    <UserMenu
                      name={session.displayName}
                      email={session.email}
                      theme={themeChoice(jar.get(THEME_COOKIE)?.value)}
                      csrfToken={session.csrfToken}
                      zone={zone}
                    />
                  </>
                }
              />
            }
          >
            {children}
            <PanelHelpPanel zone={zone} />
          </AppShell>
        </NavBadgeProvider>
      </PanelHelpProvider>
    </PanelTools>
  );
}

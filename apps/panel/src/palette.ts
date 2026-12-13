import {
  buildPaletteEntries,
  visibleNavItems,
  type GoShortcut,
  type PaletteActionSpec,
  type PaletteEntry,
  type PaletteSettingsPage,
} from '@mondapac-drive/ui';
import { adminNav } from './nav.ts';
import { settingEntries, settingsGroups } from './settings/settings-nav.ts';

// The panel's command palette (Ctrl+K), as the marketplace admin's: what it finds, and the
// "go to" shortcuts. Filtered by the same permission rule as the menu and the settings hub, so the
// three always agree; the server authorises every route.

/** Personal account pages: always allowed (own resources), found under "Account". */
const accountPages: readonly PaletteSettingsPage[] = [
  {
    id: 'account-profile',
    labelKey: 'account-menu.profile',
    href: '/account/profile',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
  {
    id: 'account-security',
    labelKey: 'account-menu.security',
    href: '/account/security',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
  {
    id: 'account-sessions',
    labelKey: 'account-menu.sessions',
    href: '/account/sessions',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
];

const settingsPages: readonly PaletteSettingsPage[] = [
  ...settingsGroups.flatMap((group) =>
    group.links.map((link) => ({
      id: link.id,
      labelKey: link.labelKey,
      keywordsKey: link.keywordsKey,
      href: link.href,
      view: link.view,
      groupLabelKey: group.labelKey,
      groupIcon: group.icon,
      rootLabelKey: 'nav.settings',
    })),
  ),
  ...accountPages,
];

export const panelActions: readonly PaletteActionSpec[] = [
  {
    id: 'invite-admin',
    labelKey: 'palette.action.invite-admin',
    href: '/team',
    icon: 'users',
    anyOf: ['identity.admin-account.invite'],
  },
  {
    id: 'create-role',
    labelKey: 'palette.action.create-role',
    href: '/roles/new',
    icon: 'shield-check',
    anyOf: ['identity.platform-role.create'],
  },
  {
    id: 'invite-courier',
    labelKey: 'palette.action.invite-courier',
    href: '/couriers',
    icon: 'user',
    anyOf: ['identity.courier-account.invite'],
  },
  {
    id: 'open-planner',
    labelKey: 'palette.action.open-planner',
    href: '/planner',
    icon: 'clipboard',
    anyOf: ['dispatch.route.view'],
  },
  {
    id: 'prepare-statement',
    labelKey: 'palette.action.prepare-statement',
    href: '/billing?prepare=1',
    icon: 'file-text',
    anyOf: ['billing.statement.prepare'],
  },
];

/** Every page, setting and action the keys allow. */
export function panelPaletteEntries(
  permissionKeys: readonly string[],
  label: (key: string) => string,
): readonly PaletteEntry[] {
  return buildPaletteEntries({
    label,
    permissionKeys,
    navItems: visibleNavItems(adminNav, new Set(permissionKeys)),
    settingsPages,
    settings: settingEntries,
    actions: panelActions,
    groupLabelKeys: Object.fromEntries((adminNav.groups ?? []).map((g) => [g.id, g.labelKey])),
  });
}

/** G then S opens Settings, G then D Deliveries, G then M the live map; each only when allowed. */
export function panelGoShortcuts(
  entries: readonly PaletteEntry[],
  label: (key: string) => string,
): readonly GoShortcut[] {
  const targets = [
    { id: 'go-settings', entry: 'page:settings', key: 's' },
    { id: 'go-deliveries', entry: 'page:deliveries', key: 'd' },
    { id: 'go-live-map', entry: 'page:live-map', key: 'm' },
  ] as const;
  return targets.flatMap(({ id, entry, key }) => {
    const href = entries.find((candidate) => candidate.id === entry)?.href;
    return href === undefined
      ? []
      : [{ id, keys: ['g', key], href, label: label(`palette.shortcuts.${id}`) }];
  });
}

export { AppShell, type AppShellProps, type BottomTab } from './shell/app-shell.tsx';
export { Sidebar, type SidebarProps } from './shell/sidebar.tsx';
export { Topbar, type Crumb, type TopbarProps } from './shell/topbar.tsx';
export {
  AccountMenu,
  initials,
  type AccountMenuLink,
  type AccountMenuProps,
} from './shell/account-menu.tsx';
export { Icon, type IconName, type IconProps } from './icon/icon.tsx';
export { Tabs, type TabItem, type TabsProps } from './shell/tabs.tsx';
export { BackLink } from './shell/back-link.tsx';
export { ShortcutGrid, type Shortcut } from './shell/shortcut-grid.tsx';
export { RouteError, RouteLoading, type RouteErrorProps } from './shell/route-states.tsx';
export {
  SIDEBAR_COOKIE,
  sidebarCollapsed,
  navTrail,
  visibleNavItems,
  type NavConfig,
  type NavItem,
} from './shell/nav.ts';
export { AuthLayout, type AuthLayoutProps, type AuthShowcaseCard } from './auth/auth-layout.tsx';
export { Banner, type BannerProps, type BannerTone } from './form/banner.tsx';
export {
  Button,
  LinkButton,
  type ButtonProps,
  type ButtonVariant,
  type LinkButtonProps,
} from './form/button.tsx';
export { TextField, type TextFieldProps } from './form/text-field.tsx';
export { OtpField, type OtpFieldProps } from './form/otp-field.tsx';
export { Card, type CardProps } from './form/card.tsx';
export { CheckboxRow, type CheckboxRowProps } from './form/checkbox-row.tsx';
export { ActionRow, type ActionRowProps } from './form/action-row.tsx';
export { FieldAction, type FieldActionProps } from './form/field-action.tsx';
export { FieldStatus, type FieldStatusProps, type FieldStatusTone } from './form/field-status.tsx';
export { FormActionBar, type FormActionBarProps } from './form/form-action-bar.tsx';
export { Select, type SelectOption, type SelectProps } from './form/select.tsx';
export { LoadError, type LoadErrorProps } from './form/load-error.tsx';
export { Badge, type BadgeProps, type BadgeTone } from './form/badge.tsx';
export { EmptyState, type EmptyStateProps, type EmptyStateSize } from './form/empty-state.tsx';
export { DataList, type DataListRow, type DataListVariant } from './data/data-list.tsx';
export { SkeletonRows } from './data/skeleton.tsx';
export { CARD_TABLE } from './data/card-table.ts';
export { MemberColumns } from './data/member-columns.tsx';
export { addressLines } from './data/address.ts';
export { EmailText } from './data/email-text.tsx';
export {
  LedgerTable,
  LedgerTotals,
  type LedgerRow,
  type LedgerTableLabels,
  type LedgerTotalItem,
} from './data/ledger.tsx';
export { ActivityTable, formatCount, type ActivityColumn } from './dashboard/activity-table.tsx';
export {
  DashboardCard,
  DistributionBar,
  StatCard,
  StatGrid,
  type DashboardCardProps,
  type DistributionPart,
  type StatCardProps,
  type StatTone,
} from './dashboard/dashboard.tsx';
export { Dialog, type DialogProps } from './overlay/dialog.tsx';
export { Menu, type MenuItem, type MenuProps } from './overlay/menu.tsx';
export { THEME_COOKIE, THEME_SCRIPT, themeChoice, type ThemeChoice } from './theme/theme.ts';
export { ThemeMenu, applyThemeChoice, type ThemeMenuProps } from './theme/theme-menu.tsx';
export {
  NotificationBell,
  NotificationDrawer,
  type NoticeItem,
  type NoticeListState,
  type NoticeTone,
  type NotificationBellProps,
  type NotificationDrawerProps,
} from './notifications/notification-drawer.tsx';
export {
  ADMIN_POLL_MILLISECONDS,
  badgeCount,
  HEARD_NONE,
  laterNotice,
  NOTICE_FILTERS,
  SELLER_POLL_MILLISECONDS,
  shouldRing,
  type NoticeFilter,
} from './notifications/notices.ts';
export { createChime, type Chime } from './notifications/chime.ts';
export {
  useNoticeFeed,
  type FeedNotice,
  type NoticeCall,
  type NoticeFeed,
  type NoticeFeedOptions,
  type NoticeFeedPage,
} from './notifications/use-notice-feed.ts';
export { NoticeCenter, type NoticeCenterProps } from './notifications/notice-center.tsx';

// Package 72: the marketplace admin's shell, command palette, help and charts.
export {
  buildSettingsMenuGroups,
  filterSettingsMenu,
  type SettingsMenu,
  type SettingsMenuGroup,
  type SettingsMenuLink,
} from './shell/settings-menu.ts';
export {
  TopbarIconButton,
  TOPBAR_ICON_CLASS,
  type TopbarIconButtonProps,
} from './shell/topbar-icon-button.tsx';
export {
  navSections,
  splitNavPlacement,
  navOpenGroups,
  NAV_OPEN_COOKIE,
  permits,
  type NavGroup,
  type NavSection,
} from './shell/nav.ts';
export {
  NavBadgeProvider,
  NAV_BADGE_CAP,
  badgeText,
  sumBadges,
  useNavBadges,
  useSetNavBadge,
  type NavBadgeValue,
} from './shell/nav-badges.tsx';
export { KpiCard, type KpiCardProps, type KpiTile } from './dashboard/kpi-card.tsx';
export { Sparkline } from './dashboard/sparkline.tsx';
export { StatDelta, type StatDeltaProps } from './dashboard/stat-delta.tsx';
export {
  LineAreaChart,
  type ChartPoint,
  type LineAreaChartProps,
} from './dashboard/line-chart.tsx';
export {
  DonutChart,
  arcWidths,
  sliceSegments,
  MIN_ARC,
  type DonutChartProps,
  type DonutSegment,
} from './dashboard/donut-chart.tsx';
export {
  StackedBarChart,
  stackSeries,
  type StackedBarChartProps,
  type StackedPoint,
  type StackedSeries,
} from './dashboard/stacked-bar-chart.tsx';
export {
  assignColorKeys,
  type CategoryKey,
  type ColorKey,
  type StatusKey,
} from './dashboard/chart-palette.ts';
export { BarList, Funnel, type BarListItem, type FunnelStep } from './dashboard/bar-list.tsx';
export {
  ChartEmpty,
  ChartError,
  ChartSkeleton,
  type ChartDataState,
  type ChartEmptyLabels,
  type ChartStateProps,
} from './dashboard/chart-states.tsx';
export { compactNumber, labelIndexes, niceTicks } from './dashboard/chart-scale.ts';
export {
  HelpProvider,
  HelpTab,
  useHelp,
  useHelpOptional,
  type HelpProviderProps,
} from './help/help-context.tsx';
export {
  bestRoute,
  resolveHelp,
  routeScore,
  type HelpPageEntry,
  type HelpPageText,
  type HelpRegistry,
  type HelpTabbedEntry,
  type HelpTabbedText,
  type HelpTextSource,
  type ResolveHelpInput,
} from './help/help-resolve.ts';
export { HelpButton, type HelpButtonProps } from './help/help-button.tsx';
export {
  HelpPanel,
  type HelpContent,
  type HelpLink,
  type HelpPanelProps,
} from './help/help-panel.tsx';
export { PageHeader, type PageHeaderProps } from './help/page-header.tsx';
export { Toaster, type ToasterProps } from './feedback/toaster.tsx';
export {
  toast,
  consumeFlash,
  flashToast,
  TOAST_FLASH_KEY,
  type ToastAction,
  type ToastOptions,
  type ToastPromiseMessages,
  type ToastType,
} from './feedback/toast-store.ts';
export {
  buildPaletteEntries,
  matchPage,
  searchPalette,
  settingHash,
  type PaletteActionSpec,
  type PaletteEntry,
  type PaletteKind,
  type PaletteSettingSpec,
  type PaletteSettingsPage,
  type PaletteSources,
} from './palette/palette-index.ts';
export {
  PanelTools,
  PageTitle,
  PaletteSearchButton,
  PinButton,
  PinMenuRow,
  ShortcutsButton,
  PinnedSection,
  RecentPages,
  type GoShortcut,
  type PanelToolsLabels,
  type PanelToolsProps,
} from './palette/panel-tools.tsx';
export {
  PIN_LIMIT,
  RECENT_LIMIT,
  browserStorage,
  prefsKey,
  readIds,
  writeIds,
  type PrefsStore,
} from './palette/panel-prefs.ts';
export { panelToolsLabels } from './palette/palette-labels.ts';
export {
  SettingsHub,
  type SettingsHubGroup,
  type SettingsHubLabels,
} from './settings/settings-hub.tsx';
export { SettingsHubHeader } from './settings/settings-hub-header.tsx';
export { NoAccess, type NoAccessProps } from './settings/no-access.tsx';

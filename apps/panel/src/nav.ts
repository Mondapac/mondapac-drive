import type { NavConfig } from '@mondapac-drive/ui';
import { AGENT_PERMISSION } from './agents/types.ts';
import { REPORTS_GROUP, reportNavItems } from './reports/pages.ts';
import { SETTINGS_VIEW_KEYS } from './settings/settings-nav.ts';

// The operations panel's nav (package 72, the owner-approved mockup, which copies the marketplace
// admin): Dashboard, then Inbox (every queue that waits on someone, with counts), then topic
// groups; Settings is pinned to the sidebar footer and opens its own menu. Each item shows only
// to an admin who holds one of its keys; the API checks every call again. Items of a page that
// has not shipped are absent, not disabled. Packages that add a page add its item to the group
// it belongs to (append-only): dispatch board and planner to `dispatch`, sellers to
// `deliveries`, shift plans to `couriers`, settlement to `money`; the Reports group lists its
// pages from `reports/pages.ts` (package 108, the marketplace's Analytics group).
export const adminNav: NavConfig = {
  groups: [
    { id: 'inbox', labelKey: 'nav.group.inbox', icon: 'inbox', compact: true, alwaysGroup: true },
    { id: 'dispatch', labelKey: 'nav.group.dispatch', icon: 'map-pin', alwaysGroup: true },
    { id: 'deliveries', labelKey: 'nav.group.deliveries', icon: 'package', alwaysGroup: true },
    { id: 'couriers', labelKey: 'nav.group.couriers', icon: 'users', alwaysGroup: true },
    { id: 'money', labelKey: 'nav.group.money', icon: 'wallet', alwaysGroup: true },
    // Package 108: one page for each topic, as the marketplace admin's Analytics group.
    { id: REPORTS_GROUP, labelKey: 'nav.group.reports', icon: 'bar-chart', alwaysGroup: true },
    { id: 'agents', labelKey: 'nav.group.agents', icon: 'briefcase' },
    { id: 'integrations', labelKey: 'nav.group.integrations', icon: 'link', alwaysGroup: true },
  ],
  items: [
    { id: 'home', icon: 'home', labelKey: 'nav.home', href: '/' },
    // Inbox: the counts come from the same first-page reads as the dashboard's cards.
    {
      id: 'exceptions',
      icon: 'alert-triangle',
      labelKey: 'nav.exceptions',
      href: '/deliveries?show=attention',
      group: 'inbox',
      anyOf: ['delivery.delivery.view'],
      badgeSource: 'deliveries-attention',
    },
    {
      id: 'applicants',
      icon: 'user',
      labelKey: 'nav.applicants',
      href: '/couriers?tab=applicants',
      group: 'inbox',
      anyOf: ['fleet.courier.view'],
      badgeSource: 'fleet-applicants',
    },
    {
      id: 'documents',
      icon: 'file-text',
      labelKey: 'nav.documents',
      href: '/couriers?tab=documents',
      group: 'inbox',
      anyOf: ['fleet.courier.view'],
      badgeSource: 'fleet-documents',
    },
    {
      id: 'payout-holds',
      icon: 'wallet',
      labelKey: 'nav.payout-holds',
      href: '/payouts',
      group: 'inbox',
      anyOf: ['payouts.ledger.view'],
      badgeSource: 'payout-lines',
    },
    {
      id: 'webhooks',
      icon: 'bell',
      labelKey: 'nav.webhooks',
      href: '/webhooks',
      group: 'inbox',
      anyOf: ['notifications.webhook-call.resend'],
      badgeSource: 'dead-webhooks',
    },
    {
      id: 'agent-inbox',
      icon: 'inbox',
      labelKey: 'nav.agent-inbox',
      href: '/agents/inbox',
      group: 'inbox',
      anyOf: [AGENT_PERMISSION.conversationReply],
    },
    // Package 91: courier safety alerts, reports and unsafe zones.
    {
      id: 'safety',
      icon: 'shield-check',
      labelKey: 'nav.safety',
      href: '/safety',
      group: 'inbox',
      anyOf: ['safety.alert.view'],
      badgeSource: 'safety-alerts',
    },
    // Dispatch board (handoff 63): first in the Dispatch group, beside the live map.
    {
      id: 'dispatch-board',
      icon: 'clipboard',
      labelKey: 'nav.dispatch-board',
      href: '/dispatch',
      group: 'dispatch',
      anyOf: ['dispatch.job.view'],
    },
    // Delivery planner (handoff 65): scheduled deliveries into routes, after the dispatch board.
    {
      id: 'planner',
      icon: 'list-checks',
      labelKey: 'nav.planner',
      href: '/planner',
      group: 'dispatch',
      anyOf: ['dispatch.route.view'],
    },
    // Demand forecast and shift suggestions (handoff 100), after the planner.
    {
      id: 'forecast',
      icon: 'bar-chart',
      labelKey: 'nav.forecast',
      href: '/forecast',
      group: 'dispatch',
      anyOf: ['forecasting.forecast.view'],
    },
    {
      id: 'live-map',
      icon: 'map-pin',
      labelKey: 'nav.live-map',
      href: '/live-map',
      group: 'dispatch',
      anyOf: ['tracking.map.view'],
    },
    {
      id: 'deliveries',
      icon: 'package',
      labelKey: 'nav.deliveries',
      href: '/deliveries',
      group: 'deliveries',
      anyOf: ['delivery.delivery.view'],
    },
    // Package 67: the marketplace's sellers, built from the pickup contact of each booking.
    {
      id: 'sellers',
      icon: 'store',
      labelKey: 'nav.sellers',
      href: '/sellers',
      group: 'deliveries',
      anyOf: ['delivery.seller.view'],
    },
    // Package 92: incidents and claims (damage, missing items, late, conduct, accidents).
    {
      id: 'incidents',
      icon: 'alert-triangle',
      labelKey: 'nav.incidents',
      href: '/incidents',
      group: 'deliveries',
      anyOf: ['incidents.incident.view'],
    },
    // Package 101: the seller scorecard (prep, wait, not ready, cold chain at the pickup).
    {
      id: 'seller-scorecard',
      icon: 'clock',
      labelKey: 'nav.seller-scorecard',
      href: '/seller-scorecard',
      group: 'deliveries',
      anyOf: ['delivery.seller.view'],
    },
    // The roster, profiles and accounts at /couriers (package 66); /fleet redirects there.
    {
      id: 'couriers',
      icon: 'users',
      labelKey: 'nav.couriers',
      href: '/couriers',
      group: 'couriers',
      anyOf: ['identity.courier-account.view', 'fleet.courier.view'],
    },
    // Package 90: reported chat messages and relay requests.
    {
      id: 'communications',
      icon: 'mail',
      labelKey: 'nav.communications',
      href: '/communications',
      group: 'dispatch',
      anyOf: ['communications.report.manage', 'communications.relay.manage'],
    },
    // Package 66: the weekly plan of employed couriers, under Couriers.
    {
      id: 'shifts',
      icon: 'clock',
      labelKey: 'nav.shifts',
      href: '/couriers/shifts',
      group: 'couriers',
      anyOf: ['fleet.courier.view'],
    },
    // The Market's vehicles with their couriers (owner's mockup, panel follow-ups).
    {
      id: 'vehicles',
      icon: 'truck',
      labelKey: 'nav.vehicles',
      href: '/couriers/vehicles',
      group: 'couriers',
      anyOf: ['fleet.courier.view'],
    },
    // Fraud and integrity review (handoff 99): cases a person decides, never automatic.
    {
      id: 'integrity',
      icon: 'shield-check',
      labelKey: 'nav.integrity',
      href: '/integrity',
      group: 'couriers',
      anyOf: ['integrity.case.view'],
    },
    {
      id: 'payouts',
      icon: 'wallet',
      labelKey: 'nav.payouts',
      href: '/payouts',
      group: 'money',
      anyOf: ['payouts.ledger.view'],
    },
    // Package 67: statements of Drive's delivery fees with the marketplace.
    {
      id: 'settlement',
      icon: 'file-text',
      labelKey: 'nav.settlement',
      href: '/billing',
      group: 'money',
      anyOf: ['billing.statement.view'],
    },
    // Package 108: the Reports group's pages, after Money (package 71's one Reports item).
    ...reportNavItems(),
    {
      id: 'agents',
      icon: 'briefcase',
      labelKey: 'nav.agents',
      href: '/agents',
      group: 'agents',
      anyOf: [AGENT_PERMISSION.view, AGENT_PERMISSION.codesIssue],
    },
    {
      id: 'merchants',
      icon: 'store',
      labelKey: 'nav.merchants',
      href: '/merchants',
      group: 'integrations',
      anyOf: ['identity.merchant.view'],
    },
    // Package 94: what couriers have added to addresses (entrance, parking, pin, notes).
    {
      id: 'places',
      icon: 'map-pin',
      labelKey: 'nav.places',
      href: '/places',
      group: 'deliveries',
      anyOf: ['places.place.view'],
    },
    // Package 104: the merchants as clients of the public API (keys, access, webhooks).
    {
      id: 'api-clients',
      icon: 'key',
      labelKey: 'nav.api-clients',
      href: '/api-clients',
      group: 'integrations',
      anyOf: ['identity.merchant.view'],
    },
    {
      id: 'settings',
      icon: 'sliders',
      labelKey: 'nav.settings',
      href: '/settings',
      anyOf: [...SETTINGS_VIEW_KEYS],
      placement: 'footer',
    },
  ],
};

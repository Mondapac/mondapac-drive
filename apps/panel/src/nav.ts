import type { NavConfig } from '@mondapac-drive/ui';
import { AGENT_PERMISSION } from './agents/types.ts';

// The operations panel's nav (marketplace panels IA 3.1). Each item shows only to an admin who
// holds one of its keys; the API checks every call again.
export const adminNav: NavConfig = {
  items: [
    { id: 'home', icon: 'home', labelKey: 'nav.home', href: '/' },
    // Dispatch board (handoff 63): first after Home. Its group is the shell's Dispatch group (72).
    {
      id: 'dispatch-board',
      icon: 'clipboard',
      labelKey: 'nav.dispatch-board',
      href: '/dispatch',
      group: 'dispatch',
      anyOf: ['dispatch.job.view'],
    },
    {
      id: 'deliveries',
      icon: 'package',
      labelKey: 'nav.deliveries',
      href: '/deliveries',
      anyOf: ['delivery.delivery.view'],
    },
    {
      id: 'live-map',
      icon: 'map-pin',
      labelKey: 'nav.live-map',
      href: '/live-map',
      anyOf: ['tracking.map.view'],
    },
    // One entry for couriers (handoff 61): their accounts (/couriers) and their fleet records
    // (/fleet, which shows this entry as active). /couriers sends an admin who may only read
    // the fleet to /fleet. Package 66 builds the one courier page.
    {
      id: 'couriers',
      icon: 'users',
      labelKey: 'nav.couriers',
      href: '/couriers',
      anyOf: ['identity.courier-account.view', 'fleet.courier.view'],
    },
    {
      id: 'payouts',
      icon: 'wallet',
      labelKey: 'nav.payouts',
      href: '/payouts',
      anyOf: ['payouts.ledger.view'],
    },
    {
      id: 'merchants',
      icon: 'store',
      labelKey: 'nav.merchants',
      href: '/merchants',
      anyOf: ['identity.merchant.view'],
    },
    {
      id: 'webhooks',
      icon: 'bell',
      labelKey: 'nav.webhooks',
      href: '/webhooks',
      anyOf: ['notifications.webhook-call.resend'],
    },
    {
      id: 'agents',
      icon: 'briefcase',
      labelKey: 'nav.agents',
      href: '/agents',
      anyOf: [AGENT_PERMISSION.view, AGENT_PERMISSION.codesIssue],
    },
    {
      id: 'agent-inbox',
      icon: 'inbox',
      labelKey: 'nav.agent-inbox',
      href: '/agents/inbox',
      anyOf: [AGENT_PERMISSION.conversationReply],
    },
    {
      id: 'team',
      icon: 'key',
      labelKey: 'nav.team',
      href: '/team',
      anyOf: ['identity.admin-account.view'],
    },
  ],
};

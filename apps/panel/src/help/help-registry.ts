// Which route shows which help text (package 72, as the marketplace admin). The texts are in
// messages/en.json under `help.pages`. A page without an entry shows no Help button.
import type { HelpRegistry } from '@mondapac-drive/ui';

export const HELP_REGISTRY: HelpRegistry = {
  pages: [
    { route: '/', slug: 'home' },
    { route: '/deliveries', slug: 'deliveries' },
    { route: '/sellers', slug: 'sellers' },
    { route: '/billing', slug: 'billing' },
    { route: '/live-map', slug: 'live-map' },
    { route: '/planner', slug: 'planner' },
    { route: '/forecast', slug: 'forecast' },
    { route: '/couriers', slug: 'couriers' },
    { route: '/fleet', slug: 'fleet' },
    { route: '/payouts', slug: 'payouts' },
    { route: '/incentives', slug: 'incentives' },
    { route: '/incentives/new', slug: 'incentives' },
    { route: '/incentives/report', slug: 'incentives' },
    { route: '/incentives/:id', slug: 'incentives' },
    { route: '/reports', slug: 'reports' },
    { route: '/reports/:page', slug: 'reports' },
    { route: '/webhooks', slug: 'webhooks' },
    { route: '/merchants', slug: 'merchants' },
    { route: '/agents', slug: 'agents' },
    { route: '/settings', slug: 'settings' },
    { route: '/team', slug: 'team' },
    { route: '/roles', slug: 'roles' },
  ],
  tabbed: [],
};

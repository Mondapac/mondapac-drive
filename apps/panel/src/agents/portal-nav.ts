import type { NavConfig } from '@mondapac-drive/ui';

// The agent portal's nav: every item shows to every agent; the API scopes each read to oneself.
export const agentNav: NavConfig = {
  items: [
    { id: 'home', icon: 'home', labelKey: 'portal.nav.home', href: '/agent' },
    { id: 'drivers', icon: 'users', labelKey: 'portal.nav.drivers', href: '/agent/drivers' },
    { id: 'earnings', icon: 'wallet', labelKey: 'portal.nav.earnings', href: '/agent/earnings' },
    {
      id: 'statements',
      icon: 'receipt',
      labelKey: 'portal.nav.statements',
      href: '/agent/statements',
    },
    { id: 'messages', icon: 'inbox', labelKey: 'portal.nav.messages', href: '/agent/messages' },
  ],
};

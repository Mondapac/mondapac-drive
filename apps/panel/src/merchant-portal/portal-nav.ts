import type { NavConfig } from '@mondapac-drive/ui';
import { canSee, type PortalRole, type Screen } from './roles.ts';
import type { Features } from './types.ts';

// The merchant portal's nav; items a role or a switched-off feature cannot use are left out.
export const merchantNavItems: readonly (NavConfig['items'][number] & { readonly id: Screen })[] = [
  { id: 'home', icon: 'home', labelKey: 'merchantPortal.nav.home', href: '/merchant' },
  { id: 'book', icon: 'plus', labelKey: 'merchantPortal.nav.book', href: '/merchant/book' },
  {
    id: 'import',
    icon: 'file-text',
    labelKey: 'merchantPortal.nav.import',
    href: '/merchant/import',
  },
  {
    id: 'deliveries',
    icon: 'package',
    labelKey: 'merchantPortal.nav.deliveries',
    href: '/merchant/deliveries',
  },
  { id: 'team', icon: 'users', labelKey: 'merchantPortal.nav.team', href: '/merchant/team' },
  {
    id: 'developers',
    icon: 'key',
    labelKey: 'merchantPortal.nav.developers',
    href: '/merchant/developers',
  },
  {
    id: 'account',
    icon: 'user',
    labelKey: 'merchantPortal.nav.account',
    href: '/merchant/account',
  },
];

export const merchantNav = (role: PortalRole, features: Features) =>
  merchantNavItems.filter((item) => canSee(item.id, role, features));

// What the portal shows by role and feature (design "Portal roles"). Presentation only: the API
// authorises every route and command again.
import type { Features } from './types.ts';

export type PortalRole = 'owner' | 'manager' | 'viewer';

/** `merchant-owner` or `owner`; anything unknown reads as the least able role. */
export function portalRole(role: string | null): PortalRole {
  const name = (role ?? '').replace(/^merchant-/u, '');
  return name === 'owner' || name === 'manager' ? name : 'viewer';
}

export type Screen = 'home' | 'book' | 'import' | 'deliveries' | 'team' | 'developers' | 'account';

export function canSee(screen: Screen, role: PortalRole, features: Features): boolean {
  switch (screen) {
    case 'book':
      return role !== 'viewer';
    case 'import':
      return role !== 'viewer' && features.bulkImport;
    case 'team':
      return role === 'owner';
    case 'developers':
      if (role === 'owner') return features.apiKeys || features.webhooks || features.plugins;
      // A manager reads webhooks only.
      return role === 'manager' && features.webhooks;
    default:
      return true;
  }
}

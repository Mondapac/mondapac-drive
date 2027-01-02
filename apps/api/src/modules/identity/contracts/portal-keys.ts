import type { PermissionKey } from '../../../platform/authz';

// The merchant portal's permission keys (package 106). identity's use cases require them and the
// merchant-portal module declares them, so identity never imports merchant-portal.

/** Admin: approve, decline and invite the owners of outside stores (platform scope). */
export const PORTAL_MERCHANT_REVIEW_KEY = 'merchant-portal.merchant.review' as PermissionKey;
/**
 * Admin: turn off a store person's second factor (package 106, review N2). Not in any default
 * role: the Platform Administrator holds it, or a custom role it grants.
 */
export const PORTAL_FACTOR_RESET_KEY = 'merchant-portal.second-factor.reset' as PermissionKey;
/** A store owner: the team (merchant scope, as the two below). */
export const PORTAL_TEAM_MANAGE_KEY = 'merchant-portal.team.manage' as PermissionKey;
/** A store owner: the store's own name and phone. */
export const PORTAL_PROFILE_MANAGE_KEY = 'merchant-portal.profile.manage' as PermissionKey;
/** A store owner: the store's API keys. */
export const PORTAL_API_KEY_MANAGE_KEY = 'merchant-portal.api-key.manage' as PermissionKey;

/** The seeded roles of a store's people, from the most able. */
export const PORTAL_ROLE_CODES = ['merchant-owner', 'merchant-manager', 'merchant-viewer'] as const;
export type PortalRoleCode = (typeof PORTAL_ROLE_CODES)[number];

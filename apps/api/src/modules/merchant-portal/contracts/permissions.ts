import { declarePermissions, definePermission } from '../../../platform/authz';
import {
  PORTAL_API_KEY_MANAGE_KEY,
  PORTAL_FACTOR_RESET_KEY,
  PORTAL_MERCHANT_REVIEW_KEY,
  PORTAL_PROFILE_MANAGE_KEY,
  PORTAL_TEAM_MANAGE_KEY,
} from '../../identity';

// The permission catalogue of the merchant portal (package 106). Identity's use cases require
// these keys (the accounts, teams and store states are identity's); this module declares them.

const key = (name: string, scope: 'platform' | 'merchant') =>
  definePermission('merchant-portal', { key: name, scope, protected: false });

/** Admin: approve, decline and invite the owners of outside stores. */
export const MERCHANT_REVIEW = key(PORTAL_MERCHANT_REVIEW_KEY, 'platform');
/** Admin: reset a store person's second factor (not in a default role). */
export const FACTOR_RESET = key(PORTAL_FACTOR_RESET_KEY, 'platform');
export const TEAM_MANAGE = key(PORTAL_TEAM_MANAGE_KEY, 'merchant');
export const PROFILE_MANAGE = key(PORTAL_PROFILE_MANAGE_KEY, 'merchant');
export const PORTAL_API_KEY_MANAGE = key(PORTAL_API_KEY_MANAGE_KEY, 'merchant');

export const MERCHANT_PORTAL_PERMISSIONS = declarePermissions('merchant-portal', [
  MERCHANT_REVIEW,
  FACTOR_RESET,
  TEAM_MANAGE,
  PROFILE_MANAGE,
  PORTAL_API_KEY_MANAGE,
]);

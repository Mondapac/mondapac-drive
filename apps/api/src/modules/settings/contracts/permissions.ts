import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of the settings module (package 69): Market settings an admin
// changes at run time instead of a deploy. Prices merchants pay and recipient texts are the
// Platform Administrator's (protected keys); a price change also needs a second admin who holds
// the approve key. The dispatch rules are the dispatcher's.

/** See every settings page, the values in force, the defaults and the history. */
export const SETTINGS_VIEW = definePermission('settings', {
  key: 'settings.market.view',
  scope: 'platform',
  protected: false,
});

/** Propose a change of the rate card, and withdraw one that has not started. */
export const PRICING_PROPOSE = definePermission('settings', {
  key: 'settings.pricing.propose',
  scope: 'platform',
  protected: true,
});

/** Approve or reject another admin's pending price change (the second person). */
export const PRICING_APPROVE = definePermission('settings', {
  key: 'settings.pricing.approve',
  scope: 'platform',
  protected: true,
});

/** Change the dispatch rules (offer rounds, radius, couriers per round). */
export const DISPATCH_MANAGE = definePermission('settings', {
  key: 'settings.dispatch.manage',
  scope: 'platform',
  protected: false,
});

/** Change service levels, booking windows, operating hours, recipient texts and service areas. */
export const OPERATIONS_MANAGE = definePermission('settings', {
  key: 'settings.operations.manage',
  scope: 'platform',
  protected: true,
});

/** Every permission the settings module declares, for its module's registration. */
export const SETTINGS_PERMISSIONS = declarePermissions('settings', [
  SETTINGS_VIEW,
  PRICING_PROPOSE,
  PRICING_APPROVE,
  DISPATCH_MANAGE,
  OPERATIONS_MANAGE,
]);

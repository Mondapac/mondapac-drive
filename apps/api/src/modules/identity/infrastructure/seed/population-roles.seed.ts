import type { SeededRole } from '../../application/ports/role-seed';

/**
 * The merchant, courier and agent scopes' roles (identity design 5.6): one system role each,
 * founded with the account (a merchant's integration account when the merchant is created, a
 * courier's account when it accepts its invitation, an agent's when it joins with a code) and
 * never granted. A system role stores no key: it
 * holds every key its scope declares, so a module that adds a merchant or courier key needs no
 * seed change.
 */
export const POPULATION_ROLES_SEED: readonly SeededRole[] = [
  {
    scope: 'merchant',
    kind: 'system',
    seedCode: 'merchant',
    seedVersion: 1,
    nameKey: 'identity.role.merchant',
    permissionKeys: [],
  },
  {
    scope: 'courier',
    kind: 'system',
    seedCode: 'courier',
    seedVersion: 1,
    nameKey: 'identity.role.courier',
    permissionKeys: [],
  },
  {
    scope: 'agent',
    kind: 'system',
    seedCode: 'agent',
    seedVersion: 1,
    nameKey: 'identity.role.agent',
    permissionKeys: [],
  },
  // The roles of a store's people in the portal (package 106): stored keys of the merchant scope.
  {
    scope: 'merchant',
    kind: 'default',
    seedCode: 'merchant-owner',
    seedVersion: 1,
    nameKey: 'identity.role.merchant-owner',
    permissionKeys: [
      'billing.fee-line.view',
      'delivery.booking.cancel',
      'delivery.booking.create',
      'delivery.booking.update',
      'delivery.booking.view',
      'delivery.quote.create',
      'merchant-portal.api-key.manage',
      'merchant-portal.profile.manage',
      'merchant-portal.team.manage',
      'notifications.webhook.manage',
      'notifications.webhook.view',
      'tracking.merchant-link.issue',
    ],
  },
  {
    scope: 'merchant',
    kind: 'default',
    seedCode: 'merchant-manager',
    seedVersion: 1,
    nameKey: 'identity.role.merchant-manager',
    permissionKeys: [
      'billing.fee-line.view',
      'delivery.booking.cancel',
      'delivery.booking.create',
      'delivery.booking.update',
      'delivery.booking.view',
      'delivery.quote.create',
      'notifications.webhook.view',
      'tracking.merchant-link.issue',
    ],
  },
  {
    scope: 'merchant',
    kind: 'default',
    seedCode: 'merchant-viewer',
    seedVersion: 1,
    nameKey: 'identity.role.merchant-viewer',
    permissionKeys: ['delivery.booking.view', 'tracking.merchant-link.issue'],
  },
];

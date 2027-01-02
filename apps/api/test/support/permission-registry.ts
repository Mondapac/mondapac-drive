import {
  effectiveKeysOf,
  registryView,
  type EffectiveKeyResolver,
} from '../../src/modules/identity/application/access/effective-keys';
import { AGENTS_PERMISSIONS } from '../../src/modules/agents/contracts/permissions';
import { BILLING_PERMISSIONS } from '../../src/modules/billing/contracts/permissions';
import { SAFETY_PERMISSIONS } from '../../src/modules/safety/contracts/permissions';
import { SETTINGS_PERMISSIONS } from '../../src/modules/settings/contracts/permissions';
import { COMMUNICATIONS_PERMISSIONS } from '../../src/modules/communications/contracts/permissions';
import { DELIVERY_PERMISSIONS } from '../../src/modules/delivery/contracts/permissions';
import { DISPATCH_PERMISSIONS } from '../../src/modules/dispatch/contracts/permissions';
import { FLEET_PERMISSIONS } from '../../src/modules/fleet/contracts/permissions';
import { INCIDENTS_PERMISSIONS } from '../../src/modules/incidents/contracts/permissions';
import { IDENTITY_PERMISSIONS } from '../../src/modules/identity/contracts/permissions';
import { MERCHANT_PORTAL_PERMISSIONS } from '../../src/modules/merchant-portal/contracts/permissions';
import { NOTIFICATIONS_PERMISSIONS } from '../../src/modules/notifications/contracts/permissions';
import { PAYOUTS_PERMISSIONS } from '../../src/modules/payouts/contracts/permissions';
import { PLACES_PERMISSIONS } from '../../src/modules/places/contracts/permissions';
import { REPORTING_PERMISSIONS } from '../../src/modules/reporting/contracts/permissions';
import { FORECASTING_PERMISSIONS } from '../../src/modules/forecasting/contracts/permissions';
import { TRACKING_PERMISSIONS } from '../../src/modules/tracking/contracts/permissions';
import { PermissionRegistry } from '../../src/platform/authz/permission-registry';

/**
 * The permission registry as the application builds it (identity slice 8a-1): the real
 * catalogues of every module that declares keys, pushed and sealed. For unit tests that need
 * "the real registry" without booting the application; the contracts test checks that the
 * booted registry holds exactly these catalogues.
 */
export function realPermissionRegistry(): PermissionRegistry {
  const registry = new PermissionRegistry();
  registry.register('identity', IDENTITY_PERMISSIONS);
  registry.register('delivery', DELIVERY_PERMISSIONS);
  registry.register('tracking', TRACKING_PERMISSIONS);
  registry.register('dispatch', DISPATCH_PERMISSIONS);
  registry.register('notifications', NOTIFICATIONS_PERMISSIONS);
  registry.register('fleet', FLEET_PERMISSIONS);
  registry.register('payouts', PAYOUTS_PERMISSIONS);
  registry.register('agents', AGENTS_PERMISSIONS);
  registry.register('billing', BILLING_PERMISSIONS);
  registry.register('safety', SAFETY_PERMISSIONS);
  registry.register('reporting', REPORTING_PERMISSIONS);
  registry.register('places', PLACES_PERMISSIONS);
  registry.register('forecasting', FORECASTING_PERMISSIONS);
  registry.register('settings', SETTINGS_PERMISSIONS);
  registry.register('incidents', INCIDENTS_PERMISSIONS);
  registry.register('communications', COMMUNICATIONS_PERMISSIONS);
  registry.register('merchant-portal', MERCHANT_PORTAL_PERMISSIONS);
  registry.seal();
  return registry;
}

/** The resolver `EFFECTIVE_KEY_RESOLVER` binds, over {@link realPermissionRegistry}. */
export function realEffectiveKeys(
  registry: PermissionRegistry = realPermissionRegistry(),
): EffectiveKeyResolver {
  const view = registryView(registry);
  return (subject) => effectiveKeysOf(subject, view);
}

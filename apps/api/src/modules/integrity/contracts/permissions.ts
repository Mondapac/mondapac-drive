import { declarePermissions, definePermission, type PermissionKey } from '../../../platform/authz';

// The permission catalogue of integrity (handoff 99), pushed into the permission registry at
// bootstrap. The Platform Administrator holds the platform keys; other roles get them in the
// role editor (the seeded operator and dispatcher roles do not yet).

const platform = (key: string) =>
  definePermission('integrity', { key, scope: 'platform', protected: false });

/** Read the review queue, a case's evidence and the shadow signals. */
export const CASE_VIEW = platform('integrity.case.view');
/** Decide a case: warn, require photo proof, suspend (with fleet's key too) or dismiss. */
export const CASE_DECIDE = platform('integrity.case.decide');

/** Fleet's key to suspend a courier, which a `suspend` decision also needs (Hassan M2). */
export const FLEET_COURIER_DECIDE = 'fleet.courier.decide' as PermissionKey;

/**
 * The courier app reports its install (a random id it keeps), mock-location readings and the
 * root/jailbreak hint, and reads whether photo proof is required. Every courier holds it.
 */
export const DEVICE_REPORT = definePermission('integrity', {
  key: 'integrity.device.report',
  scope: 'courier',
  protected: false,
});

/** Every permission integrity declares, for its module's registration. */
export const INTEGRITY_PERMISSIONS = declarePermissions('integrity', [
  CASE_VIEW,
  CASE_DECIDE,
  DEVICE_REPORT,
]);

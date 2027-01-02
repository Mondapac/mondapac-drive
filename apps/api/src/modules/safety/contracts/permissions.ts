import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of safety (package 91). Couriers hold the courier key through their
// system role. Ops: viewing alerts and reports; responding (acknowledge, resolve, review, and the
// courier's emergency contact and shared position on an alert); marking unsafe zones (dispatch
// holds jobs there).

/** The courier app's safety tools: emergency, check-ins, reports, contact. */
export const SAFETY_COURIER = definePermission('safety', {
  key: 'safety.courier.use',
  scope: 'courier',
  protected: false,
});

/** See the safety alerts, reports and zones (no contact, no position). */
export const SAFETY_VIEW = definePermission('safety', {
  key: 'safety.alert.view',
  scope: 'platform',
  protected: false,
});

/** Act on alerts and reports; see an alert's emergency contact and shared position. */
export const SAFETY_RESPOND = definePermission('safety', {
  key: 'safety.alert.respond',
  scope: 'platform',
  protected: false,
});

/** Mark and end unsafe zones. */
export const SAFETY_ZONE_MANAGE = definePermission('safety', {
  key: 'safety.zone.manage',
  scope: 'platform',
  protected: false,
});

export const SAFETY_PERMISSIONS = declarePermissions('safety', [
  SAFETY_COURIER,
  SAFETY_VIEW,
  SAFETY_RESPOND,
  SAFETY_ZONE_MANAGE,
]);

import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of places (package 94). The courier system role holds the courier
// keys; the seeded operator role holds view and manage, the dispatcher view.

const courier = (key: string) =>
  definePermission('places', { key, scope: 'courier', protected: false });
const platform = (key: string) =>
  definePermission('places', { key, scope: 'platform', protected: false });

/** Read what is known about a stop of the courier's own delivery, a gate code included. */
export const STOP_VIEW = courier('places.stop.view');
/** Add notes, correct the pin and undo an automatic arrival on the courier's own delivery. */
export const STOP_NOTE = courier('places.stop.note');
/** Read the Market's places (never a gate code) and the geofence figures. */
export const PLACE_VIEW = platform('places.place.view');
/** Hide notes, remove a gate code, forget a learned pin. */
export const PLACE_MANAGE = platform('places.place.manage');

export const PLACES_PERMISSIONS = declarePermissions('places', [
  STOP_VIEW,
  STOP_NOTE,
  PLACE_VIEW,
  PLACE_MANAGE,
]);

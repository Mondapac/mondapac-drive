import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of forecasting (handoff 100), pushed into the permission registry at
// bootstrap. Operators and dispatchers read the forecast; dispatchers, who plan the shifts, open
// and cancel open shifts; every courier may take one (the use case lets only gig couriers).

const platform = (key: string) =>
  definePermission('forecasting', { key, scope: 'platform', protected: false });
const courier = (key: string) =>
  definePermission('forecasting', { key, scope: 'courier', protected: false });

/** Read the demand forecast, suggested couriers, gaps, open shifts and the forecast's accuracy. */
export const FORECAST_VIEW = platform('forecasting.forecast.view');
/** Open a shift for gig couriers from a gap, and cancel one (audited). */
export const OPEN_SHIFT_MANAGE = platform('forecasting.open-shift.manage');
/** See the open shifts, take one and let it go again (gig couriers). */
export const OPEN_SHIFT_CLAIM = courier('forecasting.open-shift.claim');

/** Every permission forecasting declares, for its module's registration. */
export const FORECASTING_PERMISSIONS = declarePermissions('forecasting', [
  FORECAST_VIEW,
  OPEN_SHIFT_MANAGE,
  OPEN_SHIFT_CLAIM,
]);

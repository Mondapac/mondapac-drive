import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of merchant-api (package 104). A merchant's API key acts through the
// merchant system role, which holds every merchant key; the admin side reuses identity's
// merchant keys (see the use cases).

/** Use the public API v1 at all: read the key's own account, scopes and limit. */
export const API_USE = definePermission('merchant-api', {
  key: 'merchant-api.api.use',
  scope: 'merchant',
  protected: false,
});

/** Every permission merchant-api declares, for its module's registration. */
export const MERCHANT_API_PERMISSIONS = declarePermissions('merchant-api', [API_USE]);

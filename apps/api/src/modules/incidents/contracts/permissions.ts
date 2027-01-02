import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of incidents (handoff 92), pushed into the permission registry at
// bootstrap. Couriers and merchants report through their scope's key (their system role holds
// every key of its scope). Operators view, manage and propose credits; dispatchers view and
// manage (no money); approving a credit above the Market's threshold is protected (the Platform
// Administrator, or a custom role it grants), as is adjusting a courier's balance (payouts'
// own protected key, checked by payouts).

const platform = (key: string, isProtected = false) =>
  definePermission('incidents', { key, scope: 'platform', protected: isProtected });

/** Read incidents, their evidence and timeline. */
export const INCIDENT_VIEW = platform('incidents.incident.view');
/** Report incidents from the panel, take, note, add evidence, resolve without credit, close, reopen. */
export const INCIDENT_MANAGE = platform('incidents.incident.manage');
/** Resolve with a credit to the merchant (at or below the threshold it applies at once). */
export const CREDIT_PROPOSE = platform('incidents.credit.propose');
/** Approve or refuse a credit above the threshold that another admin proposed. */
export const CREDIT_APPROVE = platform('incidents.credit.approve', true);
/** The incidents report: per 1000 deliveries by type, seller and courier. */
export const INCIDENT_REPORT_VIEW = platform('incidents.report.view');

/** A courier reports an incident about its own delivery or on the road, and reads its reports. */
export const COURIER_REPORT = definePermission('incidents', {
  key: 'incidents.courier-report.create',
  scope: 'courier',
  protected: false,
});

/** A merchant (API key) reports an incident about its own delivery, and reads its incidents. */
export const MERCHANT_REPORT = definePermission('incidents', {
  key: 'incidents.merchant-report.create',
  scope: 'merchant',
  protected: false,
});

/** Every permission incidents declares, for its module's registration. */
export const INCIDENTS_PERMISSIONS = declarePermissions('incidents', [
  INCIDENT_VIEW,
  INCIDENT_MANAGE,
  CREDIT_PROPOSE,
  CREDIT_APPROVE,
  INCIDENT_REPORT_VIEW,
  COURIER_REPORT,
  MERCHANT_REPORT,
]);

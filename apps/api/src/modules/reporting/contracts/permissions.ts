import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of reporting (package 71), pushed into the permission registry at
// bootstrap. The seeded operator and dispatcher roles hold both.

const platform = (key: string) =>
  definePermission('reporting', { key, scope: 'platform', protected: false });

/** Read the Market's reports: figures only, no person named. */
export const REPORT_VIEW = platform('reporting.report.view');
/** Download a report's figures by day and service area as a CSV file. */
export const REPORT_EXPORT = platform('reporting.report.export');

/** Every permission reporting declares, for its module's registration. */
export const REPORTING_PERMISSIONS = declarePermissions('reporting', [REPORT_VIEW, REPORT_EXPORT]);

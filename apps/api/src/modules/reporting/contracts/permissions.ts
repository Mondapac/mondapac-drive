import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of reporting (package 71), pushed into the permission registry at
// bootstrap. The seeded operator role holds all three;
// the dispatcher holds view and export, without money.

const platform = (key: string) =>
  definePermission('reporting', { key, scope: 'platform', protected: false });

/** Read the Market's reports: figures only, no person named. */
export const REPORT_VIEW = platform('reporting.report.view');
/** Download a report's figures by day and service area as a CSV file. */
export const REPORT_EXPORT = platform('reporting.report.export');

/**
 * See the money figures of the reports and their CSV file: fees, courier pay and its share of
 * fees. Without it a report answers those figures as null (owner, 2026-12-13: dispatchers do not
 * see money).
 */
export const REPORT_MONEY_VIEW = platform('reporting.money.view');

/** Every permission reporting declares, for its module's registration. */
export const REPORTING_PERMISSIONS = declarePermissions('reporting', [
  REPORT_VIEW,
  REPORT_EXPORT,
  REPORT_MONEY_VIEW,
]);

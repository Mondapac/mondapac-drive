import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of incentives (handoff 98), pushed into the permission registry at
// bootstrap. Campaigns pay couriers: creating and approving one are protected keys (the Platform
// Administrator, or a custom role that grants them), and the approver must be another admin.
// Operators read campaigns, awards and the cost report. Every courier reads their own.

const platform = (key: string, isProtected = false) =>
  definePermission('incentives', { key, scope: 'platform', protected: isProtected });
const courier = (key: string) =>
  definePermission('incentives', { key, scope: 'courier', protected: false });

/** Read campaigns, their awards, the cost report and the tiers. */
export const CAMPAIGN_VIEW = platform('incentives.campaign.view');
/** Create a campaign (pending a second admin) and cancel one (audited). */
export const CAMPAIGN_MANAGE = platform('incentives.campaign.manage', true);
/** Approve or reject another admin's pending campaign (audited). */
export const CAMPAIGN_APPROVE = platform('incentives.campaign.approve', true);
/** See one's own tier, campaigns and progress, and the demand map (couriers). */
export const INCENTIVES_COURIER_VIEW = courier('incentives.courier.view');

export const INCENTIVES_PERMISSIONS = declarePermissions('incentives', [
  CAMPAIGN_VIEW,
  CAMPAIGN_MANAGE,
  CAMPAIGN_APPROVE,
  INCENTIVES_COURIER_VIEW,
]);

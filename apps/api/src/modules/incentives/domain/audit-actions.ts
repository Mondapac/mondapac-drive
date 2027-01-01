import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { CAMPAIGN_KINDS } from './settings';

// What the incentives module audits (handoff 98): an admin creating, approving, rejecting or
// cancelling a campaign. Ids, codes, dates and amounts only: never the note's text.

export const campaignCreated = defineAuditAction({
  action: 'incentives.campaign.created',
  targetType: 'incentives.campaign',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(CAMPAIGN_KINDS),
    budget: auditField.money(),
    startsAt: auditField.instant(),
    endsAt: auditField.instant(),
  },
});

export const campaignApproved = defineAuditAction({
  action: 'incentives.campaign.approved',
  targetType: 'incentives.campaign',
  actors: ['authenticated'],
  after: { budget: auditField.money() },
});

export const campaignRejected = defineAuditAction({
  action: 'incentives.campaign.rejected',
  targetType: 'incentives.campaign',
  actors: ['authenticated'],
  after: { noted: auditField.boolean() },
});

export const campaignCancelled = defineAuditAction({
  action: 'incentives.campaign.cancelled',
  targetType: 'incentives.campaign',
  actors: ['authenticated'],
  after: { spent: auditField.money() },
});

export const INCENTIVES_AUDIT_ACTIONS = [
  campaignCreated,
  campaignApproved,
  campaignRejected,
  campaignCancelled,
] as const;

import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';

// What communications audits (platform/audit): who read a delivery's conversation and what a
// dispatcher did in it. Ids and counts only, never text or a number.

export const transcriptViewedAudit = defineAuditAction({
  action: 'communications.transcript.viewed',
  targetType: 'communications.delivery',
  actors: ['authenticated'],
  after: { messages: auditField.integer(), calls: auditField.integer() },
});

export const dispatchMessageSentAudit = defineAuditAction({
  action: 'communications.message.sent',
  targetType: 'communications.delivery',
  actors: ['authenticated'],
  after: { messageId: auditField.id() },
});

export const reportResolvedAudit = defineAuditAction({
  action: 'communications.report.resolved',
  targetType: 'communications.report',
  actors: ['authenticated'],
  after: { deliveryId: auditField.id() },
});

/** The list of reported messages was read (it shows their text). Target: the list's status. */
export const reportsViewedAudit = defineAuditAction({
  action: 'communications.reports.viewed',
  targetType: 'communications.report-list',
  targetId: auditField.enumOf(['open', 'resolved'] as const),
  actors: ['authenticated'],
  after: { count: auditField.integer(), reportIds: auditField.listOf(auditField.id(), 100) },
});

export const relayClosedAudit = defineAuditAction({
  action: 'communications.relay.closed',
  targetType: 'communications.relay',
  actors: ['authenticated'],
  after: { deliveryId: auditField.id() },
});

export const COMMUNICATIONS_AUDIT_ACTIONS = [
  transcriptViewedAudit,
  dispatchMessageSentAudit,
  reportResolvedAudit,
  reportsViewedAudit,
  relayClosedAudit,
] as const;

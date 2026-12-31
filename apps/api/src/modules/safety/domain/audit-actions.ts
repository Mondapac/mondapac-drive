import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { ALERT_KINDS, REPORT_STATUSES } from './records';

// What safety audits (platform/audit): an emergency a courier raised, and what ops do with
// alerts, reports and unsafe zones. Ids, codes and instants only: never a position, a note or a
// contact.

/** A courier raised an emergency (the courier as actor). */
export const emergencyRaisedAudit = defineAuditAction({
  action: 'safety.emergency.raised',
  targetType: 'safety.alert',
  actors: ['authenticated'],
  after: { courierId: auditField.id(), withPosition: auditField.boolean() },
});

/** An admin acknowledged an alert. */
export const alertAcknowledgedAudit = defineAuditAction({
  action: 'safety.alert.acknowledged',
  targetType: 'safety.alert',
  actors: ['authenticated'],
  after: { kind: auditField.enumOf(ALERT_KINDS), courierId: auditField.id() },
});

/**
 * An admin opened an alert's detail: the courier's shared position and emergency contact
 * (personal data). Flags only, never the values.
 */
export const alertViewedAudit = defineAuditAction({
  action: 'safety.alert.viewed',
  targetType: 'safety.alert',
  actors: ['authenticated'],
  after: {
    courierId: auditField.id(),
    withPosition: auditField.boolean(),
    withContact: auditField.boolean(),
  },
});

/** An admin resolved an alert (the note stays on the alert). */
export const alertResolvedAudit = defineAuditAction({
  action: 'safety.alert.resolved',
  targetType: 'safety.alert',
  actors: ['authenticated'],
  after: { kind: auditField.enumOf(ALERT_KINDS), courierId: auditField.id() },
});

/** An admin reviewed a courier's safety report. */
export const reportReviewedAudit = defineAuditAction({
  action: 'safety.report.reviewed',
  targetType: 'safety.report',
  actors: ['authenticated'],
  after: { status: auditField.enumOf(REPORT_STATUSES), flagged: auditField.boolean() },
});

/** An admin marked an unsafe zone: dispatch holds jobs there. */
export const zoneCreatedAudit = defineAuditAction({
  action: 'safety.zone.created',
  targetType: 'safety.zone',
  actors: ['authenticated'],
  after: { areaWide: auditField.boolean(), until: auditField.instant() },
});

/** An admin ended an unsafe zone early. */
export const zoneEndedAudit = defineAuditAction({
  action: 'safety.zone.ended',
  targetType: 'safety.zone',
  actors: ['authenticated'],
  after: { endedAt: auditField.instant() },
});

export const SAFETY_AUDIT_ACTIONS = [
  emergencyRaisedAudit,
  alertAcknowledgedAudit,
  alertResolvedAudit,
  alertViewedAudit,
  reportReviewedAudit,
  zoneCreatedAudit,
  zoneEndedAudit,
] as const;

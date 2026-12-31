import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { DECISIONS } from './case';

// What integrity audits (platform/audit): who opened a case's evidence and who decided it. No
// field holds a name, a reason's text, a device key or a place.

/** An admin opened a case and its evidence. Target: the case. */
export const caseViewedAudit = defineAuditAction({
  action: 'integrity.case.viewed',
  targetType: 'integrity.case',
  actors: ['authenticated'],
  after: { signalCount: auditField.integer() },
});

/** An admin decided a case: warn, require photo proof, suspend or dismiss. Target: the case. */
export const caseDecidedAudit = defineAuditAction({
  action: 'integrity.case.decided',
  targetType: 'integrity.case',
  actors: ['authenticated'],
  after: {
    decision: auditField.enumOf(DECISIONS),
    score: auditField.integer(),
    signalCount: auditField.integer(),
    photoProofUntil: auditField.optional(auditField.instant()),
  },
});

export const INTEGRITY_AUDIT_ACTIONS = [caseViewedAudit, caseDecidedAudit] as const;

import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { CHANGE_STATUSES, SETTING_SECTIONS } from './change';

// What the settings module audits (platform/audit): who changed a Market setting, who approved
// or turned down a change, and from when it applies. The values themselves are kept on the
// change row (the settings history; the application cannot update them), never in an audit field
// (a recipient text is free text). Each entry carries `valuesDigest`, the SHA-256 of the row's
// canonical values as eight unsigned 32-bit words, so the sealed log proves which values were
// proposed and approved (Hassan M2), and `previousChangeId`, the change in force before.

/** An admin proposed a change (applied at once unless it is a price change). Target: the change. */
export const changeProposedAudit = defineAuditAction({
  action: 'settings.change.proposed',
  targetType: 'settings.change',
  actors: ['authenticated'],
  after: {
    section: auditField.enumOf(SETTING_SECTIONS),
    status: auditField.enumOf(CHANGE_STATUSES),
    effectiveFrom: auditField.instant(),
    resetToDefaults: auditField.boolean(),
    valueCount: auditField.integer(),
    valuesDigest: auditField.listOf(auditField.integer(), 8),
  },
});

/** A second admin approved or rejected a pending change, or an admin withdrew a change. Target: the change. */
export const changeDecidedAudit = defineAuditAction({
  action: 'settings.change.decided',
  targetType: 'settings.change',
  actors: ['authenticated'],
  before: {
    status: auditField.enumOf(CHANGE_STATUSES),
    /** The section's change in force when this one was decided; null: the file's defaults. */
    previousChangeId: auditField.optional(auditField.id()),
  },
  after: {
    section: auditField.enumOf(SETTING_SECTIONS),
    status: auditField.enumOf(CHANGE_STATUSES),
    effectiveFrom: auditField.instant(),
    proposedBy: auditField.id(),
    valuesDigest: auditField.listOf(auditField.integer(), 8),
  },
});

export const SETTINGS_AUDIT_ACTIONS = [changeProposedAudit, changeDecidedAudit] as const;

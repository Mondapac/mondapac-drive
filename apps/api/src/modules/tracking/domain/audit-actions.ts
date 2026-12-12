import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import type { AuditActionDefinition } from '@mondapac-drive/shared-kernel';

// What tracking audits (platform/audit): an operator issuing a recipient tracking link (package
// 64). Never the token or the link itself.

/** An operator issued a recipient tracking link for a delivery. Target: the delivery. */
export const trackingLinkIssuedAudit = defineAuditAction({
  action: 'tracking.link.issued',
  targetType: 'tracking.delivery',
  actors: ['authenticated'],
  after: { expiresAt: auditField.instant() },
});

export const TRACKING_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  trackingLinkIssuedAudit,
]);

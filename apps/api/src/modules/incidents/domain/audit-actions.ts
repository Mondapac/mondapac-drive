import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { CREDIT_STATUSES, INCIDENT_STATUSES, INCIDENT_TYPES, RESOLUTIONS } from './incident';

// What incidents audits (platform/audit, handoff 92): the steps that move money or end an
// incident. Target: the incident. Amounts are audited as money above zero (a courier recovery is
// audited with its direction).

const TARGET = 'incidents.incident';

/** An admin resolved an incident (or proposed a credit that waits for a second admin). */
export const incidentResolvedAudit = defineAuditAction({
  action: 'incidents.incident.resolved',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    type: auditField.enumOf(INCIDENT_TYPES),
    status: auditField.enumOf(INCIDENT_STATUSES),
    resolution: auditField.optional(auditField.enumOf(RESOLUTIONS)),
    creditStatus: auditField.optional(auditField.enumOf(CREDIT_STATUSES)),
    credit: auditField.optional(auditField.money()),
    version: auditField.integer(),
  },
});

/** A second admin approved or refused a pending credit. */
export const creditDecidedAudit = defineAuditAction({
  action: 'incidents.credit.decided',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    creditStatus: auditField.enumOf(CREDIT_STATUSES),
    credit: auditField.money(),
    proposedBy: auditField.id(),
    version: auditField.integer(),
  },
});

/** An admin adjusted the courier's balance for an incident (payouts audits its own entry too). */
export const courierAdjustedAudit = defineAuditAction({
  action: 'incidents.courier.adjusted',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    courierId: auditField.id(),
    amount: auditField.money(),
    recovery: auditField.boolean(),
    entryId: auditField.id(),
    version: auditField.integer(),
  },
});

/** An admin closed or reopened an incident. */
export const incidentStatusAudit = defineAuditAction({
  action: 'incidents.incident.status-changed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { status: auditField.enumOf(INCIDENT_STATUSES), version: auditField.integer() },
});

export const INCIDENTS_AUDIT_ACTIONS = [
  incidentResolvedAudit,
  creditDecidedAudit,
  courierAdjustedAudit,
  incidentStatusAudit,
] as const;

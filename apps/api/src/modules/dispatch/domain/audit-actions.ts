import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { VEHICLE_TYPES } from './courier';
import type { JobStatus } from './dispatch-job';
import { DECLINE_REASONS } from './smart-dispatch';

// The dispatcher decisions the dispatch module audits (platform/audit): who assigned or
// reassigned a delivery's courier, and who restarted offering. Ids and codes only.

/** A job's status as an audit row records it: the kernel's codes are lower-case. */
export const JOB_STATUS_CODES = [
  'waiting',
  'offering',
  'assigned',
  'exhausted',
  'collected',
  'cancelled',
] as const;
export type JobStatusCode = (typeof JOB_STATUS_CODES)[number];

export function statusCode(status: JobStatus): JobStatusCode {
  return status.toLowerCase() as JobStatusCode;
}

const status = () => auditField.enumOf(JOB_STATUS_CODES);

export const courierAssignedAudit = defineAuditAction({
  action: 'dispatch.job.courier-assigned',
  targetType: 'dispatch.job',
  actors: ['authenticated'],
  before: { status: status(), courierId: auditField.optional(auditField.id()) },
  after: {
    status: status(),
    courierId: auditField.id(),
    vehicle: auditField.enumOf(VEHICLE_TYPES),
  },
});

export const offeringRestartedAudit = defineAuditAction({
  action: 'dispatch.job.offering-restarted',
  targetType: 'dispatch.job',
  actors: ['authenticated'],
  before: { status: status() },
  after: { status: status() },
});

const ROUTE_STATUS_CODES = ['planned', 'released', 'in-progress', 'done', 'dissolved'] as const;

/** A route's courier and vehicle were named (handoff 65). */
export const routeCourierAssignedAudit = defineAuditAction({
  action: 'dispatch.route.courier-assigned',
  targetType: 'dispatch.route',
  actors: ['authenticated'],
  before: { courierId: auditField.optional(auditField.id()) },
  after: { courierId: auditField.id(), vehicle: auditField.enumOf(VEHICLE_TYPES) },
});

/** A route was handed to its courier: every delivery on it is assigned to them. */
export const routeReleasedAudit = defineAuditAction({
  action: 'dispatch.route.released',
  targetType: 'dispatch.route',
  actors: ['authenticated', 'system'],
  before: { status: auditField.enumOf(ROUTE_STATUS_CODES) },
  after: {
    status: auditField.enumOf(ROUTE_STATUS_CODES),
    courierId: auditField.id(),
    vehicle: auditField.enumOf(VEHICLE_TYPES),
    deliveryIds: auditField.listOf(auditField.id(), 50),
  },
});

/** A planned route was deleted (by a dispatcher, or at the cut-off without a courier). */
export const routeDissolvedAudit = defineAuditAction({
  action: 'dispatch.route.dissolved',
  targetType: 'dispatch.route',
  actors: ['authenticated', 'system'],
  before: {
    status: auditField.enumOf(ROUTE_STATUS_CODES),
    deliveryIds: auditField.listOf(auditField.id(), 50),
  },
  after: { status: auditField.enumOf(ROUTE_STATUS_CODES) },
});

/**
 * A route was locked from auto-plan or unlocked (package 81): by a dispatcher's toggle (`explicit`)
 * or by a change made by hand while the Market locks manual edits (`manual-edit`).
 */
export const routeLockChangedAudit = defineAuditAction({
  action: 'dispatch.route.lock-changed',
  targetType: 'dispatch.route',
  actors: ['authenticated'],
  before: { locked: auditField.boolean() },
  after: {
    locked: auditField.boolean(),
    cause: auditField.enumOf(['explicit', 'manual-edit'] as const),
  },
});

const MODE_SCOPES = ['market', 'area'] as const;

/**
 * A dispatcher paused automatic dispatch (handoff 80, owner decision 5): for the Market or one
 * area, with a reason; the reason itself stays in `dispatch.pauses` (free text is not audited).
 */
export const automationPausedAudit = defineAuditAction({
  action: 'dispatch.automation.paused',
  targetType: 'dispatch.pause',
  actors: ['authenticated'],
  after: {
    scope: auditField.enumOf(MODE_SCOPES),
    resumeAt: auditField.optional(auditField.instant()),
  },
});

/**
 * Automatic dispatch resumed: a dispatcher ended the pause, or (actor system) the sweep ended it
 * at its resume time (Hassan L5, package 81).
 */
export const automationResumedAudit = defineAuditAction({
  action: 'dispatch.automation.resumed',
  targetType: 'dispatch.pause',
  actors: ['authenticated', 'system'],
  before: { scope: auditField.enumOf(MODE_SCOPES) },
});

/** A dispatcher marked a delivery "manual only", or gave it back to automatic dispatch. */
export const jobManualOnlyAudit = defineAuditAction({
  action: 'dispatch.job.manual-only-changed',
  targetType: 'dispatch.job',
  actors: ['authenticated'],
  before: { manualOnly: auditField.boolean(), status: status() },
  after: { manualOnly: auditField.boolean(), status: status() },
});

/** A dispatcher kept a courier out of automatic dispatch, or let them back in. */
export const courierManualOnlyAudit = defineAuditAction({
  action: 'dispatch.courier.manual-only-changed',
  targetType: 'dispatch.courier',
  actors: ['authenticated'],
  before: { manualOnly: auditField.boolean() },
  after: { manualOnly: auditField.boolean() },
});

/** A dispatcher confirmed the smart dispatcher's suggestion (assisted mode). */
export const suggestionConfirmedAudit = defineAuditAction({
  action: 'dispatch.job.suggestion-confirmed',
  targetType: 'dispatch.job',
  actors: ['authenticated'],
  before: { status: status() },
  after: {
    status: status(),
    courierId: auditField.id(),
    action: auditField.enumOf(['offer', 'direct'] as const),
  },
});

/** An employee declined a direct assignment, with a reason from the Market's list. */
export const directDeclinedAudit = defineAuditAction({
  action: 'dispatch.job.direct-declined',
  targetType: 'dispatch.job',
  actors: ['authenticated'],
  before: { status: status() },
  after: { status: status(), reason: auditField.enumOf(DECLINE_REASONS) },
});

/**
 * A delivery at risk of being late was moved to another courier before pickup (handoff 96): by
 * a dispatcher, or by the delay watch when automatic rescue is on (the system actor).
 */
export const jobRescuedAudit = defineAuditAction({
  action: 'dispatch.job.rescued',
  targetType: 'dispatch.job',
  actors: ['authenticated', 'system'],
  before: { status: status(), courierId: auditField.optional(auditField.id()) },
  after: {
    status: status(),
    courierId: auditField.id(),
    vehicle: auditField.enumOf(VEHICLE_TYPES),
    automatic: auditField.boolean(),
    gainMinutes: auditField.optional(auditField.integer()),
  },
});

export const DISPATCH_AUDIT_ACTIONS = [
  automationPausedAudit,
  automationResumedAudit,
  jobManualOnlyAudit,
  courierManualOnlyAudit,
  suggestionConfirmedAudit,
  directDeclinedAudit,
  courierAssignedAudit,
  offeringRestartedAudit,
  routeCourierAssignedAudit,
  routeReleasedAudit,
  routeDissolvedAudit,
  routeLockChangedAudit,
  jobRescuedAudit,
] as const;

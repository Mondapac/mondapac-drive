import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { COURIER_STATUSES, EMPLOYMENT_TYPES, SUSPENSION_REASONS } from './courier-status';
import { FORCE_OFFLINE_REASONS } from './courier-state';
import { REJECTION_REASONS } from './documents';

// The operator decisions the fleet module audits (platform/audit). Every document verification
// and every change of a courier's standing is recorded with the operator who made it. No field
// holds a document number, a name or free text.

const status = () => auditField.enumOf(COURIER_STATUSES);

/** The approval records the terms the operator confirmed, which decide the documents asked. */
const terms = () => ({
  status: status(),
  employmentType: auditField.enumOf(EMPLOYMENT_TYPES),
  coldChainCapable: auditField.boolean(),
});

export const courierApproved = defineAuditAction({
  action: 'fleet.courier.approved',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  before: terms(),
  after: terms(),
});

export const courierSuspendedAudit = defineAuditAction({
  action: 'fleet.courier.suspended',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  before: { status: status() },
  after: { status: status(), reason: auditField.enumOf(SUSPENSION_REASONS) },
});

export const courierReinstated = defineAuditAction({
  action: 'fleet.courier.reinstated',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  before: { status: status() },
  after: { status: status() },
});

export const courierOffboarded = defineAuditAction({
  action: 'fleet.courier.offboarded',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  before: { status: status() },
  after: { status: status() },
});

export const documentVerified = defineAuditAction({
  action: 'fleet.document.verified',
  targetType: 'fleet.document',
  actors: ['authenticated'],
  after: {
    courierId: auditField.id(),
    /** What the courier declared, and what the operator read on the document. */
    declaredExpiresAt: auditField.optional(auditField.instant()),
    expiresAt: auditField.optional(auditField.instant()),
  },
});

export const documentRejected = defineAuditAction({
  action: 'fleet.document.rejected',
  targetType: 'fleet.document',
  actors: ['authenticated'],
  after: { courierId: auditField.id(), reason: auditField.enumOf(REJECTION_REASONS) },
});

export const documentRevoked = defineAuditAction({
  action: 'fleet.document.revoked',
  targetType: 'fleet.document',
  actors: ['authenticated'],
  after: { courierId: auditField.id(), reason: auditField.enumOf(REJECTION_REASONS) },
});

/** Recorded when an operator, not the courier, takes a courier's vehicle out of use. */
export const vehicleDeactivated = defineAuditAction({
  action: 'fleet.vehicle.deactivated',
  targetType: 'fleet.vehicle',
  actors: ['authenticated'],
  after: { courierId: auditField.id() },
});

/** Payouts adds the Market's sales tax to a registered contractor's earnings: money moves on it. */
export const courierTaxRegistrationSet = defineAuditAction({
  action: 'fleet.courier.tax-registration-set',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  before: { taxRegistered: auditField.boolean() },
  after: { taxRegistered: auditField.boolean() },
});

/** An operator replaced a vehicle's capacity (the rate card's default, or the courier's). */
export const vehicleCapacitySet = defineAuditAction({
  action: 'fleet.vehicle.capacity-set',
  targetType: 'fleet.vehicle',
  actors: ['authenticated'],
  before: { maxWeightGrams: auditField.integer(), maxVolumeLitres: auditField.integer() },
  after: {
    courierId: auditField.id(),
    maxWeightGrams: auditField.integer(),
    maxVolumeLitres: auditField.integer(),
  },
});

/** Recorded when an operator downloads a courier's document file (identity documents). */
export const documentDownloaded = defineAuditAction({
  action: 'fleet.document.downloaded',
  targetType: 'fleet.document',
  actors: ['authenticated'],
  after: { courierId: auditField.id() },
});

/** An operator moved a courier's shift to offline, with a reason code. */
export const courierForcedOffline = defineAuditAction({
  action: 'fleet.courier.forced-offline',
  targetType: 'fleet.courier',
  actors: ['authenticated'],
  after: { reason: auditField.enumOf(FORCE_OFFLINE_REASONS) },
});

/** An operator messaged a courier. The message id only: never the text. */
export const courierMessageSent = defineAuditAction({
  action: 'fleet.courier.message-sent',
  targetType: 'fleet.courier-message',
  actors: ['authenticated'],
  after: { courierId: auditField.id() },
});

// Shift plans (handoff 66). A day is recorded as the instant its shift starts (the local date and
// time in the Market's zone), a week as the instant its Monday starts: no free text.

/** An operator set (created or replaced) a courier's planned shift. */
export const plannedShiftSet = defineAuditAction({
  action: 'fleet.shift-plan.shift-set',
  targetType: 'fleet.planned-shift',
  actors: ['authenticated'],
  after: {
    courierId: auditField.id(),
    startsAt: auditField.instant(),
    minutes: auditField.integer(),
  },
});

export const plannedShiftRemoved = defineAuditAction({
  action: 'fleet.shift-plan.shift-removed',
  targetType: 'fleet.planned-shift',
  actors: ['authenticated'],
  before: { courierId: auditField.id(), startsAt: auditField.instant() },
});

/** A week's shifts were copied into another week (the target id is a fresh id of the action). */
export const shiftPlanCopied = defineAuditAction({
  action: 'fleet.shift-plan.copied',
  targetType: 'fleet.shift-plan-week',
  actors: ['authenticated'],
  after: {
    fromWeek: auditField.instant(),
    toWeek: auditField.instant(),
    copied: auditField.integer(),
    skipped: auditField.integer(),
  },
});

/** A week was published: couriers now see its shifts. */
export const shiftPlanPublished = defineAuditAction({
  action: 'fleet.shift-plan.published',
  targetType: 'fleet.shift-plan-week',
  actors: ['authenticated'],
  after: {
    week: auditField.instant(),
    shifts: auditField.integer(),
    couriers: auditField.integer(),
  },
});

export const FLEET_AUDIT_ACTIONS = [
  courierForcedOffline,
  courierMessageSent,
  plannedShiftSet,
  plannedShiftRemoved,
  shiftPlanCopied,
  shiftPlanPublished,
  courierApproved,
  courierSuspendedAudit,
  courierReinstated,
  courierOffboarded,
  documentVerified,
  documentRejected,
  documentRevoked,
  vehicleDeactivated,
  courierTaxRegistrationSet,
  vehicleCapacitySet,
  documentDownloaded,
] as const;

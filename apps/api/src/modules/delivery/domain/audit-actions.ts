import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import type { AuditActionDefinition } from '@mondapac-drive/shared-kernel';
import { CREDIT_SHARES, FAILURE_REASONS } from './admin-operations';
import { SCAN_STAGES } from './parcel-scanning';

// What delivery audits (platform/audit, package 64): an admin's changes to a delivery after
// booking and an admin's look at a proof photo. Target: the delivery. No field holds a name,
// a phone, an address or a note.

const TARGET = 'delivery.delivery';

/** An admin changed the drop-off contact or notes before pickup; which fields, never values. */
export const dropoffEditedAudit = defineAuditAction({
  action: 'delivery.dropoff.edited',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    contactName: auditField.boolean(),
    contactPhone: auditField.boolean(),
    notes: auditField.boolean(),
  },
});

/** An admin marked the delivery failed at the door. */
export const markedFailedAudit = defineAuditAction({
  action: 'delivery.delivery.marked-failed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { reason: auditField.enumOf(FAILURE_REASONS) },
});

/** An admin sent the courier back to the door for another attempt. */
export const reattemptStartedAudit = defineAuditAction({
  action: 'delivery.delivery.reattempt-started',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { attempt: auditField.integer() },
});

/** An admin started the return of a failed delivery to the merchant. */
export const returnStartedAudit = defineAuditAction({
  action: 'delivery.delivery.return-started',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { attempt: auditField.integer() },
});

/** An admin booked a copy of the delivery for its merchant. */
export const bookedAgainAudit = defineAuditAction({
  action: 'delivery.delivery.booked-again',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { newDeliveryId: auditField.id() },
});

/** An admin asked for a credit note on the delivery's fee. */
export const creditRequestedAudit = defineAuditAction({
  action: 'delivery.credit.requested',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { share: auditField.enumOf(CREDIT_SHARES), amount: auditField.integer() },
});

/** An admin opened a proof-of-delivery photo. */
export const proofPhotoViewedAudit = defineAuditAction({
  action: 'delivery.proof-photo.viewed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { photoId: auditField.id() },
});

/**
 * An operator saved a seller's ops profile (opening hours, handover notes). Target: the profile.
 * The texts are free text and never audited: only whether each is set, and the version.
 */
export const sellerProfileUpdatedAudit = defineAuditAction({
  action: 'delivery.seller-profile.updated',
  targetType: 'delivery.seller-profile',
  actors: ['authenticated'],
  after: {
    hoursSet: auditField.boolean(),
    handoverNotesSet: auditField.boolean(),
    version: auditField.integer(),
  },
});

/**
 * A dispatcher lifted a blocked parcel-scan guard (package 93): the stage, what blocked it and
 * how many parcels were unscanned. The reason is in the custody log, not here.
 */
export const custodyOverriddenAudit = defineAuditAction({
  action: 'delivery.custody.overridden',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    stage: auditField.enumOf(SCAN_STAGES),
    guard: auditField.enumOf(['parcel.scan-required', 'parcel.wrong-parcel'] as const),
    missing: auditField.integer(),
  },
});

/** An admin opened an ID photo taken at the door (package 102). */
export const idImageViewedAudit = defineAuditAction({
  action: 'delivery.id-image.viewed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { imageId: auditField.id() },
});

export const DELIVERY_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  dropoffEditedAudit,
  markedFailedAudit,
  reattemptStartedAudit,
  returnStartedAudit,
  bookedAgainAudit,
  creditRequestedAudit,
  proofPhotoViewedAudit,
  sellerProfileUpdatedAudit,
  custodyOverriddenAudit,
  idImageViewedAudit,
]);

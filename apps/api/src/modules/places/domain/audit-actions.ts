import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import type { AuditActionDefinition } from '@mondapac-drive/shared-kernel';

// What places audits (package 94): an admin's removals, a courier's changes of a place and every
// reveal of a gate code. Target: the place. No field holds an address, a note or a code.

const TARGET = 'places.place';

export const noteHiddenAudit = defineAuditAction({
  action: 'places.note.hidden',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { noteId: auditField.id() },
});

export const accessCodeRemovedAudit = defineAuditAction({
  action: 'places.access-code.removed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { removed: auditField.boolean() },
});

export const pinForgottenAudit = defineAuditAction({
  action: 'places.pin.forgotten',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { samples: auditField.integer() },
});

export const accessCodeRevealedAudit = defineAuditAction({
  action: 'places.access-code.revealed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: { deliveryId: auditField.id(), stop: auditField.enumOf(['pickup', 'dropoff']) },
});

/** Which fields a courier changed; never their values. */
export const placeChangedAudit = defineAuditAction({
  action: 'places.place.changed',
  targetType: TARGET,
  actors: ['authenticated'],
  after: {
    deliveryId: auditField.id(),
    entrance: auditField.boolean(),
    parking: auditField.boolean(),
    accessCodeSet: auditField.boolean(),
    accessCodeCleared: auditField.boolean(),
  },
});

export const PLACES_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  noteHiddenAudit,
  accessCodeRemovedAudit,
  pinForgottenAudit,
  accessCodeRevealedAudit,
  placeChangedAudit,
]);

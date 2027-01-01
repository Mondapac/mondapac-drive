import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';

// What the forecasting module audits (handoff 100): an admin creating or cancelling an open shift,
// and a courier taking or letting one go. Ids, times and counts only: no name or free text.

const shift = () => ({
  startsAt: auditField.instant(),
  minutes: auditField.integer(),
  wanted: auditField.integer(),
});

export const openShiftCreated = defineAuditAction({
  action: 'forecasting.open-shift.created',
  targetType: 'forecasting.open-shift',
  actors: ['authenticated'],
  after: shift(),
});

export const openShiftCancelled = defineAuditAction({
  action: 'forecasting.open-shift.cancelled',
  targetType: 'forecasting.open-shift',
  actors: ['authenticated'],
  after: { takers: auditField.integer() },
});

export const openShiftClaimed = defineAuditAction({
  action: 'forecasting.open-shift.claimed',
  targetType: 'forecasting.open-shift',
  actors: ['authenticated'],
  after: { takers: auditField.integer() },
});

export const openShiftReleased = defineAuditAction({
  action: 'forecasting.open-shift.released',
  targetType: 'forecasting.open-shift',
  actors: ['authenticated'],
  after: { takers: auditField.integer() },
});

export const FORECASTING_AUDIT_ACTIONS = [
  openShiftCreated,
  openShiftCancelled,
  openShiftClaimed,
  openShiftReleased,
] as const;

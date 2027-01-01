import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { APPROVAL_KINDS } from './approval';
import { CHARGE_PURPOSES } from './charge';
import { MANUAL_HOLDS, PAYMENT_TERMS } from './payment-account';

// What billing audits about payments (package 105): who opened an account, changed its methods,
// held its credit, charged it, and who asked for and decided each two-admin change. Amounts are
// `money` (above zero); card numbers are never known.

const GATEWAYS = ['stripe', 'square', 'fake'] as const;

export const paymentAccountOpenedAudit = defineAuditAction({
  action: 'billing.payment-account.opened',
  targetType: 'billing.payment-account',
  actors: ['authenticated'],
  after: {
    merchantId: auditField.id(),
    gateway: auditField.enumOf(GATEWAYS),
    terms: auditField.enumOf(PAYMENT_TERMS),
  },
});

export const paymentMethodsChangedAudit = defineAuditAction({
  action: 'billing.payment-methods.changed',
  targetType: 'billing.payment-account',
  actors: ['authenticated'],
  after: {
    merchantId: auditField.id(),
    change: auditField.enumOf(['setup-started', 'added', 'removed', 'default-set'] as const),
    methodId: auditField.optional(auditField.id()),
  },
});

export const creditHoldSetAudit = defineAuditAction({
  action: 'billing.credit-hold.set',
  targetType: 'billing.payment-account',
  actors: ['authenticated'],
  before: { manualHold: auditField.enumOf(MANUAL_HOLDS), held: auditField.boolean() },
  after: { manualHold: auditField.enumOf(MANUAL_HOLDS), held: auditField.boolean() },
});

export const chargeRequestedAudit = defineAuditAction({
  action: 'billing.charge.requested',
  targetType: 'billing.charge',
  actors: ['authenticated'],
  after: {
    merchantId: auditField.id(),
    purpose: auditField.enumOf(CHARGE_PURPOSES),
    amount: auditField.money(),
    statementId: auditField.optional(auditField.id()),
  },
});

export const approvalRequestedAudit = defineAuditAction({
  action: 'billing.payment-approval.requested',
  targetType: 'billing.payment-approval',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(APPROVAL_KINDS),
    merchantId: auditField.id(),
    targetId: auditField.id(),
    amount: auditField.optional(auditField.money()),
  },
});

export const approvalDecidedAudit = defineAuditAction({
  action: 'billing.payment-approval.decided',
  targetType: 'billing.payment-approval',
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(APPROVAL_KINDS),
    decision: auditField.enumOf(['approved', 'rejected', 'withdrawn'] as const),
    targetId: auditField.id(),
  },
});

export const PAYMENT_AUDIT_ACTIONS = [
  paymentAccountOpenedAudit,
  paymentMethodsChangedAudit,
  creditHoldSetAudit,
  chargeRequestedAudit,
  approvalRequestedAudit,
  approvalDecidedAudit,
] as const;

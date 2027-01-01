import {
  defineEvent,
  eventField,
  type Id,
  type PendingEvent,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { CHARGE_PURPOSES, OVERPAID_CODES, type Charge } from './charge';
import { HOLD_REASONS, type PaymentAccount } from './payment-account';

// What billing publishes about payments (package 105): ids and codes only, never an amount.

/** A charge ended: paid, or failed after its last try. */
export const CHARGE_SETTLED = defineEvent({
  type: 'billing.charge-settled.v1',
  aggregateType: 'charge',
  payload: {
    chargeId: eventField.id(),
    merchantId: eventField.id(),
    purpose: eventField.enumOf(CHARGE_PURPOSES),
    outcome: eventField.enumOf(['succeeded', 'failed'] as const),
    statementId: eventField.optional(eventField.id()),
  },
});

/**
 * A merchant paid a charge a second time (an earlier try went through after the charge was paid
 * or replaced): the admins refund the extra payment at the provider (Hassan, package 105).
 */
export const OVERPAYMENT_DETECTED = defineEvent({
  type: 'billing.overpayment-detected.v1',
  aggregateType: 'charge',
  payload: {
    chargeId: eventField.id(),
    merchantId: eventField.id(),
    reason: eventField.enumOf(OVERPAID_CODES),
  },
});

/** A merchant's bookings were stopped or allowed again. */
export const CREDIT_HOLD_CHANGED = defineEvent({
  type: 'billing.credit-hold-changed.v1',
  aggregateType: 'payment-account',
  payload: {
    accountId: eventField.id(),
    merchantId: eventField.id(),
    held: eventField.boolean(),
    /** The rules' reason, or `manual` for an admin's hold, `none` when released. */
    reason: eventField.enumOf([...HOLD_REASONS, 'manual', 'none'] as const),
  },
});

/**
 * A one-off payment started with the gateway port (a tip, package 95) was paid. Its owner set
 * `paymentId` and `purpose` in the payment's metadata when it started it.
 */
export const ONE_OFF_PAYMENT_COMPLETED = defineEvent({
  type: 'billing.one-off-payment-completed.v1',
  aggregateType: 'one-off-payment',
  payload: {
    paymentId: eventField.id(),
    purpose: eventField.enumOf(['tip'] as const),
    gateway: eventField.enumOf(['stripe', 'square', 'fake'] as const),
  },
});

export const PAYMENT_EVENTS = [
  CHARGE_SETTLED,
  OVERPAYMENT_DETECTED,
  CREDIT_HOLD_CHANGED,
  ONE_OFF_PAYMENT_COMPLETED,
] as const;

export function overpaymentDetectedEvent(charge: Charge, at: Temporal.Instant): PendingEvent {
  return OVERPAYMENT_DETECTED.record({
    aggregateId: charge.id as Id,
    aggregateVersion: charge.version,
    occurredAt: at,
    payload: {
      chargeId: charge.id as Id,
      merchantId: charge.merchantId as Id,
      reason:
        charge.failureCode === 'payments.paid-twice'
          ? 'payments.paid-twice'
          : 'payments.paid-after-end',
    },
  });
}

export function chargeSettledEvent(charge: Charge, at: Temporal.Instant): PendingEvent {
  return CHARGE_SETTLED.record({
    aggregateId: charge.id as Id,
    aggregateVersion: charge.version,
    occurredAt: at,
    payload: {
      chargeId: charge.id as Id,
      merchantId: charge.merchantId as Id,
      purpose: charge.purpose,
      outcome: charge.status === 'succeeded' ? 'succeeded' : 'failed',
      statementId: charge.statementId === null ? null : (charge.statementId as Id),
    },
  });
}

export function creditHoldChangedEvent(
  account: PaymentAccount,
  at: Temporal.Instant,
): PendingEvent {
  return CREDIT_HOLD_CHANGED.record({
    aggregateId: account.id as Id,
    aggregateVersion: account.version,
    occurredAt: at,
    payload: {
      accountId: account.id as Id,
      merchantId: account.merchantId as Id,
      held: account.held,
      reason: !account.held
        ? 'none'
        : account.manualHold === 'hold'
          ? 'manual'
          : (account.ruleHold ?? 'manual'),
    },
  });
}

export function oneOffPaymentEvent(
  payment: {
    readonly paymentId: string;
    readonly purpose: 'tip';
    readonly gateway: 'stripe' | 'square' | 'fake';
  },
  at: Temporal.Instant,
): PendingEvent {
  return ONE_OFF_PAYMENT_COMPLETED.record({
    aggregateId: payment.paymentId as Id,
    aggregateVersion: 1,
    occurredAt: at,
    payload: {
      paymentId: payment.paymentId as Id,
      purpose: payment.purpose,
      gateway: payment.gateway,
    },
  });
}

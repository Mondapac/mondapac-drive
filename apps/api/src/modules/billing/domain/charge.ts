import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { ChargeOutcome, GatewayId, GatewayRefusal } from './gateway-terms';
import { BillingDomainError } from './errors';

// A charge of a merchant (package 105): a statement's amount, or a wallet top-up. It is paid
// through the gateway (tried on a schedule, retried after a failure), from the wallet (prepaid
// statements), or recorded as paid outside Drive (two admins). `shadow` is what automatic
// charging would have sent while it is in shadow: it is never sent.

export const CHARGE_PURPOSES = ['statement', 'top-up'] as const;
export type ChargePurpose = (typeof CHARGE_PURPOSES)[number];

export const CHARGE_VIA = ['gateway', 'wallet', 'offline'] as const;
export type ChargeVia = (typeof CHARGE_VIA)[number];

export const CHARGE_STATUSES = [
  'scheduled',
  'sending',
  'processing',
  'succeeded',
  'failed',
  'cancelled',
  'shadow',
] as const;
export type ChargeStatus = (typeof CHARGE_STATUSES)[number];

/** Statuses that still owe an answer: a statement with one is not charged again. */
export const OPEN_CHARGE_STATUSES: readonly ChargeStatus[] = ['scheduled', 'sending', 'processing'];

export interface Charge {
  readonly id: string;
  readonly accountId: string;
  readonly merchantId: string;
  readonly purpose: ChargePurpose;
  readonly statementId: string | null;
  readonly amount: bigint;
  readonly currency: string;
  readonly via: ChargeVia;
  readonly gateway: GatewayId | null;
  readonly methodId: string | null;
  readonly status: ChargeStatus;
  /**
   * Tries the gateway answered for good (a transient refusal does not count). The try in flight
   * (`sending`) is number `attempts + 1`; a `processing` one is number `attempts`.
   */
  readonly attempts: number;
  readonly nextAttemptAt: Temporal.Instant | null;
  readonly chargeRef: string | null;
  readonly failureCode: string | null;
  /**
   * The provider's id of a second payment for this charge (an earlier try paid after all, once
   * the charge was paid or replaced): money to refund at the provider. Null otherwise.
   */
  readonly extraChargeRef: string | null;
  /** Refunded so far (succeeded refunds). */
  readonly refunded: bigint;
  /** The admin who asked, or `system`. */
  readonly requestedBy: string;
  readonly reference: string | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
  readonly version: number;
}

/** The idempotency key of the next try: the same until the gateway answers it for good. */
export function attemptKey(charge: Pick<Charge, 'id' | 'attempts'>): string {
  return `${charge.id}:${charge.attempts + 1}`;
}

function changed(charge: Charge, now: Temporal.Instant, patch: Partial<Charge>): Charge {
  return { ...charge, ...patch, updatedAt: now, version: charge.version + 1 };
}

/** Claims a scheduled (or stuck sending) charge for a try. */
export function sending(charge: Charge, now: Temporal.Instant): Charge {
  if (charge.status !== 'scheduled' && charge.status !== 'sending') {
    throw new BillingDomainError('charge.not-open', 'The charge is not waiting for a try');
  }
  if (charge.via !== 'gateway') {
    throw new BillingDomainError('charge.not-open', 'Only a gateway charge is sent');
  }
  return changed(charge, now, { status: 'sending' });
}

const DAY_MS = 86_400_000;

/**
 * The charge after the gateway's answer to a try. Succeeded and processing record the
 * provider's id. A failure schedules the next try by `retryDays` (days after this one) or ends
 * the charge when none is left. A transient refusal may have reached the provider, so the try
 * stays `sending` (never cancellable): the same key is sent again once it is stuck
 * (`retryMinutes` is shown as the next try).
 */
export function afterTry(
  charge: Charge,
  answer:
    | { readonly ok: true; readonly value: ChargeOutcome }
    | { readonly ok: false; readonly error: GatewayRefusal },
  retryDays: readonly number[],
  now: Temporal.Instant,
  retryMinutes = 15,
): Charge {
  if (!answer.ok && answer.error.transient) {
    return changed(charge, now, {
      status: 'sending',
      failureCode: answer.error.code,
      nextAttemptAt: now.add({ milliseconds: retryMinutes * 60_000 }),
    });
  }
  const attempts = charge.attempts + 1;
  if (answer.ok && answer.value.status !== 'failed') {
    return changed(charge, now, {
      attempts,
      status: answer.value.status,
      chargeRef: answer.value.chargeRef ?? charge.chargeRef,
      failureCode: null,
      nextAttemptAt: null,
      settledAt: answer.value.status === 'succeeded' ? now : null,
    });
  }
  const failureCode = answer.ok
    ? (answer.value.failureCode ?? 'gateway.failed')
    : answer.error.code;
  const chargeRef = answer.ok ? (answer.value.chargeRef ?? charge.chargeRef) : charge.chargeRef;
  return failedTry(charge, attempts, failureCode, chargeRef, retryDays, now);
}

function failedTry(
  charge: Charge,
  attempts: number,
  failureCode: string,
  chargeRef: string | null,
  retryDays: readonly number[],
  now: Temporal.Instant,
): Charge {
  const wait = retryDays[attempts - 1];
  if (wait === undefined) {
    return changed(charge, now, {
      attempts,
      status: 'failed',
      failureCode,
      chargeRef,
      nextAttemptAt: null,
    });
  }
  return changed(charge, now, {
    attempts,
    status: 'scheduled',
    failureCode,
    chargeRef,
    nextAttemptAt: now.add({ milliseconds: wait * DAY_MS }),
  });
}

/**
 * What a webhook reports of a charge that was processing (a bank debit) or whose answer was
 * lost. A success settles it; a failure takes the retry schedule like a failed try. A report of
 * a charge already settled changes nothing (undefined).
 */
export function afterReport(
  charge: Charge,
  report: {
    readonly status: 'succeeded' | 'failed';
    readonly failureCode?: string;
    readonly chargeRef: string;
  },
  retryDays: readonly number[],
  now: Temporal.Instant,
): Charge | undefined {
  if (charge.status !== 'processing' && charge.status !== 'sending') return undefined;
  if (report.status === 'succeeded') {
    return changed(charge, now, {
      attempts: charge.status === 'sending' ? charge.attempts + 1 : charge.attempts,
      status: 'succeeded',
      chargeRef: report.chargeRef,
      failureCode: null,
      nextAttemptAt: null,
      settledAt: now,
    });
  }
  const attempts = charge.status === 'sending' ? charge.attempts + 1 : charge.attempts;
  return failedTry(
    charge,
    attempts,
    report.failureCode ?? 'gateway.failed',
    report.chargeRef,
    retryDays,
    now,
  );
}

/** The number of the try a report may speak of now: the one in flight, or none. */
export function currentAttempt(charge: Charge): number | undefined {
  if (charge.status === 'sending') return charge.attempts + 1;
  if (charge.status === 'processing') return charge.attempts;
  return undefined;
}

/**
 * Whether a provider's report is about the charge's current try: by the try number the provider
 * carried back, else (no number) by the provider id of a processing try. A report of an earlier
 * try is stale and never moves the current one.
 */
export function reportsCurrentTry(
  charge: Charge,
  report: { readonly attempt?: number; readonly chargeRef: string },
): boolean {
  const current = currentAttempt(charge);
  if (current === undefined) return false;
  if (report.attempt !== undefined) {
    if (report.attempt !== current) return false;
    return (
      charge.status !== 'processing' ||
      charge.chargeRef === null ||
      charge.chargeRef === report.chargeRef
    );
  }
  return charge.status === 'processing' && charge.chargeRef === report.chargeRef;
}

/**
 * A success the provider reports for a try that is not the current one (a late webhook, a try
 * whose answer was lost). The money was taken: the charge is paid by it, unless it is already
 * paid or replaced (`replaced`), in which case it keeps its state and is flagged for a refund.
 * Undefined when the report is the charge's own recorded success.
 */
/** Codes of a charge paid a second time: the extra payment is refunded at the provider. */
export const OVERPAID_CODES = ['payments.paid-twice', 'payments.paid-after-end'] as const;

export function paidByEarlierTry(
  charge: Charge,
  chargeRef: string,
  replaced: boolean,
  now: Temporal.Instant,
): Charge | undefined {
  if (charge.extraChargeRef === chargeRef) return undefined;
  if (charge.status === 'succeeded') {
    if (charge.chargeRef === chargeRef) return undefined;
    return changed(charge, now, { failureCode: 'payments.paid-twice', extraChargeRef: chargeRef });
  }
  if (charge.via !== 'gateway' || charge.status === 'shadow') return undefined;
  if (replaced || charge.status === 'cancelled') {
    return changed(charge, now, {
      failureCode: 'payments.paid-after-end',
      extraChargeRef: chargeRef,
    });
  }
  return changed(charge, now, {
    status: 'succeeded',
    chargeRef,
    failureCode: null,
    nextAttemptAt: null,
    settledAt: now,
  });
}

export function cancelled(charge: Charge, now: Temporal.Instant): Charge {
  if (charge.status !== 'scheduled' && charge.status !== 'shadow') {
    throw new BillingDomainError('charge.not-cancellable', 'Only a scheduled charge is cancelled');
  }
  return changed(charge, now, { status: 'cancelled', nextAttemptAt: null });
}

/** What may still be refunded of a charge, less refunds already asked for and not ended. */
export function refundable(charge: Charge, pendingRefunds: bigint): bigint {
  if (charge.status !== 'succeeded' || charge.via !== 'gateway') return 0n;
  const left = charge.amount - charge.refunded - pendingRefunds;
  return left > 0n ? left : 0n;
}

export const REFUND_STATUSES = ['sending', 'pending', 'succeeded', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export interface Refund {
  readonly id: string;
  readonly chargeId: string;
  readonly merchantId: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly status: RefundStatus;
  readonly refundRef: string | null;
  readonly failureCode: string | null;
  readonly reason: string;
  readonly requestedBy: string;
  readonly approvedBy: string | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

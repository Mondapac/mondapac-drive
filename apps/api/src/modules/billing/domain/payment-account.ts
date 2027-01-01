import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { GatewayId, MethodKind } from './gateway-terms';
import { BillingDomainError } from './errors';

// A merchant's payment account (package 105): how it pays Drive (prepaid wallet or postpaid
// statements), through which gateway, with which saved method, and whether its credit is held.
// Money is minor units of the account's currency.

export const PAYMENT_TERMS = ['prepaid', 'postpaid'] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

/** An admin's hand on the credit hold: none, held whatever the rules say, or released. */
export const MANUAL_HOLDS = ['none', 'hold', 'release'] as const;
export type ManualHold = (typeof MANUAL_HOLDS)[number];

/** Why the rules would hold a merchant's credit. */
export const HOLD_REASONS = ['credit-limit', 'overdue', 'payment-failed'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export type FeatureMode = 'off' | 'shadow' | 'on';

export interface PaymentAccount {
  readonly id: string;
  readonly merchantId: string;
  readonly gateway: GatewayId;
  /** The customer at the gateway; null until it is created. */
  readonly customerRef: string | null;
  readonly currency: string;
  readonly terms: PaymentTerms;
  readonly termsDays: number;
  readonly creditLimit: bigint;
  /** Whether issued statements are charged to the default method (postpaid). */
  readonly autoCharge: boolean;
  readonly defaultMethodId: string | null;
  readonly manualHold: ManualHold;
  readonly manualHoldReason: string | null;
  /** What the rules found at the last review; recorded in shadow too. */
  readonly ruleHold: HoldReason | null;
  /** Whether new bookings are stopped now. */
  readonly held: boolean;
  readonly heldSince: Temporal.Instant | null;
  readonly reviewedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

/** A saved method, as Drive keeps it: the gateway's reference and what may be shown. */
export interface PaymentMethod {
  readonly id: string;
  readonly accountId: string;
  readonly ref: string;
  readonly kind: MethodKind;
  readonly brand: string | null;
  readonly last4: string | null;
  readonly expMonth: number | null;
  readonly expYear: number | null;
  readonly createdAt: Temporal.Instant;
  readonly removedAt: Temporal.Instant | null;
}

export interface AccountTerms {
  readonly terms: PaymentTerms;
  readonly termsDays: number;
  readonly creditLimit: bigint;
  readonly autoCharge: boolean;
  readonly gateway: GatewayId;
}

export function openAccount(
  input: {
    readonly id: string;
    readonly merchantId: string;
    readonly currency: string;
    readonly now: Temporal.Instant;
  } & AccountTerms,
): PaymentAccount {
  assertTerms(input);
  return {
    id: input.id,
    merchantId: input.merchantId,
    gateway: input.gateway,
    customerRef: null,
    currency: input.currency,
    terms: input.terms,
    termsDays: input.termsDays,
    creditLimit: input.creditLimit,
    autoCharge: input.autoCharge,
    defaultMethodId: null,
    manualHold: 'none',
    manualHoldReason: null,
    ruleHold: null,
    held: false,
    heldSince: null,
    reviewedAt: null,
    createdAt: input.now,
    updatedAt: input.now,
    version: 1,
  };
}

export function assertTerms(terms: AccountTerms): void {
  if (!Number.isInteger(terms.termsDays) || terms.termsDays < 0 || terms.termsDays > 90) {
    throw new BillingDomainError('payments.bad-terms', 'Terms are 0 to 90 days');
  }
  if (terms.creditLimit < 0n) {
    throw new BillingDomainError('payments.bad-terms', 'The credit limit is not below zero');
  }
}

export function touched(account: PaymentAccount, now: Temporal.Instant): PaymentAccount {
  return { ...account, updatedAt: now, version: account.version + 1 };
}

export function withTerms(
  account: PaymentAccount,
  terms: AccountTerms,
  now: Temporal.Instant,
): PaymentAccount {
  assertTerms(terms);
  // Another gateway knows another customer: the methods are added again there.
  const moved = terms.gateway !== account.gateway;
  return touched(
    {
      ...account,
      ...terms,
      ...(moved ? { customerRef: null, defaultMethodId: null } : {}),
    },
    now,
  );
}

/**
 * Whether bookings stop: an admin's hold always does, an admin's release never does, and
 * otherwise the rules' reason does when credit hold is `on` (in `shadow` it is only recorded).
 */
export function effectiveHold(
  manual: ManualHold,
  rule: HoldReason | null,
  mode: FeatureMode,
): boolean {
  if (manual === 'hold') return true;
  if (manual === 'release') return false;
  return mode === 'on' && rule !== null;
}

/** The account after a review or a manual change: `held` and its start follow the inputs. */
export function reviewed(
  account: PaymentAccount,
  change: {
    readonly manual?: ManualHold;
    readonly manualReason?: string | null;
    readonly rule: HoldReason | null;
  },
  mode: FeatureMode,
  now: Temporal.Instant,
): PaymentAccount {
  const manual = change.manual ?? account.manualHold;
  const held = effectiveHold(manual, change.rule, mode);
  return {
    ...account,
    manualHold: manual,
    manualHoldReason:
      change.manualReason === undefined ? account.manualHoldReason : change.manualReason,
    ruleHold: change.rule,
    held,
    heldSince: held ? (account.held ? account.heldSince : now) : null,
    reviewedAt: now,
    updatedAt: now,
    version: account.version + 1,
  };
}

/** What the rules see of a merchant's money at a review. */
export interface CreditPosition {
  /** Prepaid: the wallet's balance (may be negative). */
  readonly walletBalance: bigint;
  /** Fees not yet on an issued statement (gross). */
  readonly openFees: bigint;
  /** Issued statements not paid (gross). */
  readonly unpaid: bigint;
  /** The oldest unpaid statement's due instant, or null. */
  readonly oldestDue: Temporal.Instant | null;
  /** Whether a statement's charge failed after its last try. */
  readonly failedCharge: boolean;
}

/**
 * The rules' reason to hold: a statement whose charge failed for good, one overdue past the
 * grace, or exposure over the limit. Postpaid exposure is what is unpaid plus the open fees;
 * prepaid, what the wallet holds less the open fees may go below zero by the limit at most.
 */
export function holdReasonOf(
  account: Pick<PaymentAccount, 'terms' | 'creditLimit'>,
  position: CreditPosition,
  graceDays: number,
  now: Temporal.Instant,
): HoldReason | null {
  if (account.terms === 'postpaid') {
    if (position.failedCharge) return 'payment-failed';
    if (
      position.oldestDue !== null &&
      now.epochMilliseconds > position.oldestDue.epochMilliseconds + graceDays * 86_400_000
    ) {
      return 'overdue';
    }
    return position.unpaid + position.openFees > account.creditLimit ? 'credit-limit' : null;
  }
  return position.walletBalance - position.openFees < -account.creditLimit ? 'credit-limit' : null;
}

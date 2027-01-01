/**
 * The HTTP contract of package 105 (payment gateways: how merchants pay Drive), fixed so the API
 * and the panel build in parallel. Same conventions as `http.ts`: ids are strings, instants
 * ISO-8601 UTC, amounts `Minor` (signed integer minor units as decimal text) of the row's
 * `currency`. Population: the admin cookie session; every POST and DELETE needs `x-csrf-token`.
 * Errors are `{ statusCode, code, details? }`. Every read is `no-store`. No card or bank number
 * is ever known to Drive: a method shows its kind, brand and last four digits only.
 *
 * Base path: `/billing/admin/payments`.
 */

import type { Minor } from './http';

// Permission keys (platform scope). view and manage are not protected; charge and approve are.
export const PAYMENT_VIEW_KEY = 'billing.payment.view';
export const PAYMENT_MANAGE_KEY = 'billing.payment.manage';
export const PAYMENT_CHARGE_KEY = 'billing.payment.charge';
export const PAYMENT_APPROVE_KEY = 'billing.payment.approve';

export type GatewayCode = 'stripe' | 'square' | 'fake';
export type MethodKindCode = 'card' | 'becs';
export type PaymentTermsCode = 'prepaid' | 'postpaid';
export type ManualHoldCode = 'none' | 'hold' | 'release';
export type HoldReasonCode = 'credit-limit' | 'overdue' | 'payment-failed';
export type ChargePurposeCode = 'statement' | 'top-up';
export type ChargeViaCode = 'gateway' | 'wallet' | 'offline';
export type ChargeStatusCode =
  'scheduled' | 'sending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'shadow';
export type ApprovalKindCode = 'refund' | 'account-terms' | 'mark-paid';
export type ApprovalStatusCode = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type WalletEntryKindCode = 'top-up' | 'statement' | 'refund';

/** `GET /accounts?held=true|false` (view) 200 `{ accounts: PaymentAccountRow[] }`, held first, at most 500. */
export interface PaymentAccountRow {
  readonly id: string;
  readonly merchantId: string;
  readonly gateway: GatewayCode;
  /** Whether the gateway has a customer for the merchant yet. */
  readonly hasCustomer: boolean;
  readonly currency: string;
  readonly terms: PaymentTermsCode;
  readonly termsDays: number;
  readonly creditLimit: Minor;
  readonly autoCharge: boolean;
  readonly defaultMethodId: string | null;
  readonly manualHold: ManualHoldCode;
  readonly manualHoldReason: string | null;
  /** What the rules found at the last review (also in shadow), or null. */
  readonly ruleHold: HoldReasonCode | null;
  /** Whether new bookings are stopped now. */
  readonly held: boolean;
  readonly heldSince: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
  readonly version: number;
}

export interface PaymentMethodRow {
  readonly id: string;
  readonly kind: MethodKindCode;
  /** `visa`, `mastercard`, ...; null for a bank account. */
  readonly brand: string | null;
  readonly last4: string | null;
  readonly expMonth: number | null;
  readonly expYear: number | null;
  readonly isDefault: boolean;
  readonly createdAt: string;
}

export interface ChargeRow {
  readonly id: string;
  readonly merchantId: string;
  readonly purpose: ChargePurposeCode;
  readonly statementId: string | null;
  readonly amount: Minor;
  readonly currency: string;
  readonly via: ChargeViaCode;
  readonly gateway: GatewayCode | null;
  readonly status: ChargeStatusCode;
  readonly attempts: number;
  readonly nextAttemptAt: string | null;
  /** The gateway's code of the last failure (`stripe.card_declined`), or null. */
  readonly failureCode: string | null;
  /**
   * Paid a second time (`failureCode` payments.paid-twice or payments.paid-after-end): refund the
   * extra payment at the gateway. The gateway's id of it is never sent to the panel.
   */
  readonly overpaid: boolean;
  readonly refunded: Minor;
  /** An admin's account id, or `system`. */
  readonly requestedBy: string;
  /** A statement paid outside Drive: its transfer reference. */
  readonly reference: string | null;
  readonly createdAt: string;
  readonly settledAt: string | null;
}

export interface WalletEntryRow {
  readonly id: string;
  readonly kind: WalletEntryKindCode;
  /** Signed: a top-up is positive. */
  readonly amount: Minor;
  readonly currency: string;
  readonly sourceId: string;
  readonly occurredAt: string;
}

export interface ApprovalRow {
  readonly id: string;
  readonly kind: ApprovalKindCode;
  readonly merchantId: string;
  /** The charge (refund), account (account-terms) or statement (mark-paid). */
  readonly targetId: string;
  /**
   * refund: `{ amount: Minor, currency }`; account-terms: `{ terms, termsDays, creditLimit: Minor,
   * autoCharge, gateway }`; mark-paid: `{ reference, amount: Minor, currency }`.
   */
  readonly payload: Readonly<Record<string, string | number | boolean>>;
  readonly reason: string;
  readonly status: ApprovalStatusCode;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
}

/**
 * `GET /accounts/:merchantId` (view) 200, 404 `payments.account-not-found`. Also the answer of
 * every account change below.
 */
export interface PaymentAccountDetail extends PaymentAccountRow {
  readonly methods: readonly PaymentMethodRow[];
  /** Prepaid: the wallet's balance. Postpaid: "0". */
  readonly walletBalance: Minor;
  /** Fees not yet on an issued statement. */
  readonly openFees: Minor;
  /** Issued statements not yet paid (postpaid). */
  readonly unpaid: Minor;
  /** Newest first, at most 50. */
  readonly charges: readonly ChargeRow[];
  /** Newest first, at most 50. */
  readonly walletEntries: readonly WalletEntryRow[];
  /** The merchant's two-admin requests, newest first, at most 50. */
  readonly approvals: readonly ApprovalRow[];
  /** False when the account's gateway has no credentials in this deployment. */
  readonly gatewayReady: boolean;
}

/** `POST /accounts` (manage) `{ merchantId }` 201 PaymentAccountDetail; 409 `payments.account-exists`, 409 `payments.no-gateway`. */
export interface OpenAccountBody {
  readonly merchantId: string;
}

/**
 * `POST /accounts/:merchantId/method-setup` (manage) 200 `{ setup }`: `redirect` (Stripe: open
 * `url` in a new tab; the merchant comes back to the panel) or `card-form` (Square's Web Payments
 * SDK ids; the form's token goes to `POST /accounts/:merchantId/methods`). 502
 * `payments.gateway-refused`.
 */
export type MethodSetupBody =
  | { readonly kind: 'redirect'; readonly url: string; readonly expiresAt: string | null }
  | {
      readonly kind: 'card-form';
      readonly applicationId: string;
      readonly locationId: string;
      readonly environment: 'sandbox' | 'production';
    };

/** `POST /accounts/:merchantId/methods` (manage) `{ sourceToken }` 200 PaymentAccountDetail. */
export interface AttachMethodBody {
  readonly sourceToken: string;
}

// `POST /accounts/:merchantId/methods/refresh` (manage) 200 PaymentAccountDetail.
// `POST /accounts/:merchantId/methods/:methodId/default` (manage) 200 PaymentAccountDetail.
// `DELETE /accounts/:merchantId/methods/:methodId` (manage) 200 PaymentAccountDetail.

/** `POST /accounts/:merchantId/credit-hold` (manage) 200 PaymentAccountDetail. */
export interface CreditHoldBody {
  readonly hold: ManualHoldCode;
  /** Required (1..500) unless `hold` is `none`. */
  readonly reason: string;
}

/**
 * `POST /accounts/:merchantId/top-ups` (charge, protected) `{ amount }` 200 ChargeRow: tried at
 * once. 422 `payments.top-up-out-of-range`, `payments.not-prepaid`, `payments.no-method`.
 */
export interface TopUpBody {
  readonly amount: Minor;
}

/** `POST /accounts/:merchantId/terms-requests` (approve) 201 ApprovalRow; 409 `payments.request-pending`. */
export interface TermsRequestBody {
  readonly terms: PaymentTermsCode;
  readonly termsDays: number;
  readonly creditLimit: Minor;
  readonly autoCharge: boolean;
  readonly gateway: GatewayCode;
  readonly reason: string;
}

// `GET /charges?merchantId=&status=&overpaid=true` (view) 200 `{ charges: ChargeRow[] }`, newest first, at most 200.

/**
 * `POST /statements/:statementId/charge` (charge, protected) 200 ChargeRow: tried at once.
 * 409 `payments.already-charging`, 422 `payments.statement-not-issued`, `payments.no-method`.
 */

/** `POST /statements/:statementId/mark-paid-requests` (approve) 201 ApprovalRow. */
export interface MarkPaidBody {
  readonly reference: string;
  readonly reason: string;
}

/** `POST /charges/:chargeId/refund-requests` (approve) 201 ApprovalRow; 422 `payments.refund-too-large`, `payments.refund-window-closed`. */
export interface RefundRequestBody {
  readonly amount: Minor;
  readonly reason: string;
}

// `GET /approvals?status=&merchantId=` (view) 200 `{ approvals: ApprovalRow[] }`, newest first, at most 200.

/**
 * `POST /approvals/:approvalId/decision` (approve) 200 ApprovalRow. 403 `approval.same-admin`
 * when the asker decides; 409 `approval.not-pending`.
 */
export interface DecisionBody {
  readonly decision: 'approved' | 'rejected';
  readonly note?: string;
}

// `POST /approvals/:approvalId/withdraw` (approve) 200 ApprovalRow; 403 `approval.not-yours`.

/**
 * Gateway webhooks (no session; the gateway's signature is the authentication):
 * `POST /payments/<MARKET>/webhooks/stripe` (Stripe-Signature), `/square`
 * (x-square-hmacsha256-signature over the registered URL and body), `/fake` (dev and tests).
 * 200 `{ received: true }`; 400 `payments.webhook-signature-invalid` / `-payload-invalid`; 503
 * `payments.webhook-retry-later` (the gateway sends it again).
 */

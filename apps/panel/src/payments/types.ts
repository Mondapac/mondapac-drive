// Payment gateways (package 105), as the panel reads them:
// `apps/api/src/modules/billing/contracts/payments-http.ts`. Amounts are minor units as decimal
// text with the row's currency beside them.

export const PAYMENT_KEYS = {
  view: 'billing.payment.view',
  manage: 'billing.payment.manage',
  charge: 'billing.payment.charge',
  approve: 'billing.payment.approve',
} as const;

export const GATEWAYS = ['stripe', 'square', 'fake'] as const;
export type Gateway = (typeof GATEWAYS)[number];
export type Terms = 'prepaid' | 'postpaid';
export type ManualHold = 'none' | 'hold' | 'release';
export type HoldReason = 'credit-limit' | 'overdue' | 'payment-failed';
export type ChargeStatus =
  'scheduled' | 'sending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'shadow';
export type ApprovalKind = 'refund' | 'account-terms' | 'mark-paid';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface PaymentAccountRow {
  readonly id: string;
  readonly merchantId: string;
  readonly gateway: Gateway;
  readonly hasCustomer: boolean;
  readonly currency: string;
  readonly terms: Terms;
  readonly termsDays: number;
  readonly creditLimit: string;
  readonly autoCharge: boolean;
  readonly defaultMethodId: string | null;
  readonly manualHold: ManualHold;
  readonly manualHoldReason: string | null;
  readonly ruleHold: HoldReason | null;
  readonly held: boolean;
  readonly heldSince: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
  readonly version: number;
}

export interface PaymentMethodRow {
  readonly id: string;
  readonly kind: 'card' | 'becs';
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
  readonly purpose: 'statement' | 'top-up';
  readonly statementId: string | null;
  readonly amount: string;
  readonly currency: string;
  readonly via: 'gateway' | 'wallet' | 'offline';
  readonly gateway: Gateway | null;
  readonly status: ChargeStatus;
  readonly attempts: number;
  readonly nextAttemptAt: string | null;
  readonly failureCode: string | null;
  /** Paid a second time: refund the extra payment at the gateway. */
  readonly overpaid: boolean;
  readonly refunded: string;
  readonly requestedBy: string;
  readonly reference: string | null;
  readonly createdAt: string;
  readonly settledAt: string | null;
}

export interface WalletEntryRow {
  readonly id: string;
  readonly kind: 'top-up' | 'statement' | 'refund';
  readonly amount: string;
  readonly currency: string;
  readonly sourceId: string;
  readonly occurredAt: string;
}

export interface ApprovalRow {
  readonly id: string;
  readonly kind: ApprovalKind;
  readonly merchantId: string;
  readonly targetId: string;
  readonly payload: Readonly<Record<string, string | number | boolean>>;
  readonly reason: string;
  readonly status: ApprovalStatus;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
}

export interface PaymentAccountDetail extends PaymentAccountRow {
  readonly methods: readonly PaymentMethodRow[];
  readonly walletBalance: string;
  readonly openFees: string;
  readonly unpaid: string;
  readonly charges: readonly ChargeRow[];
  readonly walletEntries: readonly WalletEntryRow[];
  readonly approvals: readonly ApprovalRow[];
  readonly gatewayReady: boolean;
}

export type MethodSetup =
  | { readonly kind: 'redirect'; readonly url: string; readonly expiresAt: string | null }
  | {
      readonly kind: 'card-form';
      readonly applicationId: string;
      readonly locationId: string;
      readonly environment: 'sandbox' | 'production';
    };

export const PAYMENTS_API = 'billing/admin/payments';

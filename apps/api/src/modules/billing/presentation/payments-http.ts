import type { PaymentAccountDetail as Detail } from '../application/use-cases/mandates.use-case';
import type { PaymentApproval } from '../domain/approval';
import type { Charge } from '../domain/charge';
import type { PaymentAccount, PaymentMethod } from '../domain/payment-account';
import type { WalletEntry } from '../domain/wallet';
import type { MethodSetup } from '../../../platform/payments/payment-gateway';
import type {
  ApprovalRow,
  ChargeRow,
  MethodSetupBody,
  PaymentAccountDetail,
  PaymentAccountRow,
  PaymentMethodRow,
  WalletEntryRow,
} from '../contracts/payments-http';

/** The status of each payment refusal; a code not listed is a broken rule (422). */
export const PAYMENT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'payments.account-not-found': 404,
  'payments.charge-not-found': 404,
  'payments.approval-not-found': 404,
  'payments.method-not-found': 404,
  'payments.account-exists': 409,
  'payments.no-gateway': 409,
  'payments.already-charging': 409,
  'payments.top-up-pending': 409,
  'payments.already-paid': 409,
  'payments.charge-in-flight': 409,
  'payments.request-pending': 409,
  'approval.not-pending': 409,
  'approval.same-admin': 403,
  'approval.not-yours': 403,
  'payments.gateway-refused': 502,
});

const minor = (value: bigint): string => value.toString();
const at = (value: { toString(): string } | null): string | null =>
  value === null ? null : value.toString();

export function accountRowBody(account: PaymentAccount): PaymentAccountRow {
  return {
    id: account.id,
    merchantId: account.merchantId,
    gateway: account.gateway,
    hasCustomer: account.customerRef !== null,
    currency: account.currency,
    terms: account.terms,
    termsDays: account.termsDays,
    creditLimit: minor(account.creditLimit),
    autoCharge: account.autoCharge,
    defaultMethodId: account.defaultMethodId,
    manualHold: account.manualHold,
    manualHoldReason: account.manualHoldReason,
    ruleHold: account.ruleHold,
    held: account.held,
    heldSince: at(account.heldSince),
    reviewedAt: at(account.reviewedAt),
    createdAt: account.createdAt.toString(),
    version: account.version,
  };
}

function methodBody(method: PaymentMethod, defaultId: string | null): PaymentMethodRow {
  return {
    id: method.id,
    kind: method.kind,
    brand: method.brand,
    last4: method.last4,
    expMonth: method.expMonth,
    expYear: method.expYear,
    isDefault: method.id === defaultId,
    createdAt: method.createdAt.toString(),
  };
}

export function chargeBody(charge: Charge): ChargeRow {
  return {
    id: charge.id,
    merchantId: charge.merchantId,
    purpose: charge.purpose,
    statementId: charge.statementId,
    amount: minor(charge.amount),
    currency: charge.currency,
    via: charge.via,
    gateway: charge.gateway,
    status: charge.status,
    attempts: charge.attempts,
    nextAttemptAt: at(charge.nextAttemptAt),
    failureCode: charge.failureCode,
    overpaid: charge.extraChargeRef !== null,
    refunded: minor(charge.refunded),
    requestedBy: charge.requestedBy,
    reference: charge.reference,
    createdAt: charge.createdAt.toString(),
    settledAt: at(charge.settledAt),
  };
}

function entryBody(entry: WalletEntry): WalletEntryRow {
  return {
    id: entry.id,
    kind: entry.kind,
    amount: minor(entry.amount),
    currency: entry.currency,
    sourceId: entry.sourceId,
    occurredAt: entry.occurredAt.toString(),
  };
}

export function approvalBody(approval: PaymentApproval): ApprovalRow {
  return {
    id: approval.id,
    kind: approval.kind,
    merchantId: approval.merchantId,
    targetId: approval.targetId,
    payload: approval.payload,
    reason: approval.reason,
    status: approval.status,
    requestedBy: approval.requestedBy,
    requestedAt: approval.requestedAt.toString(),
    decidedBy: approval.decidedBy,
    decidedAt: at(approval.decidedAt),
    decisionNote: approval.decisionNote,
  };
}

export function accountDetailBody(detail: Detail): PaymentAccountDetail {
  return {
    ...accountRowBody(detail.account),
    methods: detail.methods.map((method) => methodBody(method, detail.account.defaultMethodId)),
    walletBalance: minor(detail.walletBalance),
    openFees: minor(detail.openFees),
    unpaid: minor(detail.unpaid),
    charges: detail.charges.map(chargeBody),
    walletEntries: detail.walletEntries.map(entryBody),
    approvals: detail.approvals.map(approvalBody),
    gatewayReady: detail.gatewayReady,
  };
}

export function setupBody(setup: MethodSetup): MethodSetupBody {
  return setup.kind === 'redirect'
    ? { kind: 'redirect', url: setup.url, expiresAt: at(setup.expiresAt) }
    : setup;
}

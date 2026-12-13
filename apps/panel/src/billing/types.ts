// Settlement with the marketplace (package 67, `modules/billing/contracts/http.ts`). Amounts are
// integer minor units as decimal text (credits are negative), the currency sits beside them.

export const BILLING_KEYS = {
  view: 'billing.statement.view',
  prepare: 'billing.statement.prepare',
  issue: 'billing.statement.issue',
} as const;

export const PERIODS = ['week', 'month'] as const;
export type Period = (typeof PERIODS)[number];

export type StatementStatus = 'draft' | 'issued';

export interface StatementRow {
  readonly id: string;
  readonly merchantId: string;
  readonly period: Period;
  /** First day of the period in the Market's zone, `YYYY-MM-DD`. */
  readonly periodStart: string;
  /** The day after the period's last day (exclusive), `YYYY-MM-DD`. */
  readonly periodEnd: string;
  readonly status: StatementStatus;
  readonly currency: string;
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
  readonly lineCount: number;
  readonly checkoutTotal: string;
  readonly preparedAt: string;
  readonly issuedAt: string | null;
}

export interface StatementList {
  readonly statements: readonly StatementRow[];
}

export interface GstLine {
  readonly kind: string;
  readonly count: number;
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
}

/** A delivery fee whose checkout fee differs from what Drive charges. */
export interface Mismatch {
  readonly deliveryId: string;
  readonly deliveryNumber: number | null;
  readonly externalReference: string;
  readonly amount: string;
  readonly checkoutFee: string | null;
  readonly difference: string | null;
}

export interface Reconciliation {
  readonly checkoutTotal: string;
  readonly reportedCount: number;
  readonly unreportedCount: number;
  /** Checkout fees minus the statement's delivery fees. */
  readonly difference: string;
  readonly mismatches: readonly Mismatch[];
}

export interface StatementDetail extends StatementRow {
  /** The Market's name for its sales tax ("GST", "VAT"). */
  readonly taxLabel: string;
  readonly gstLines: readonly GstLine[];
  readonly reconciliation: Reconciliation;
  readonly credits: {
    readonly count: number;
    readonly total: string;
    /** Credits cut down to the delivery's fee. */
    readonly capped: number;
  };
  /** True once the period is over: only then can the statement be issued. */
  readonly periodEnded: boolean;
  readonly version: number;
}

export interface LineRow {
  readonly id: string;
  readonly kind: string;
  readonly deliveryId: string;
  readonly deliveryNumber: number | null;
  readonly externalReference: string;
  readonly sellerName: string;
  readonly occurredAt: string;
  readonly amount: string;
  readonly tax: string;
  readonly net: string;
  readonly currency: string;
  readonly checkoutFee: string | null;
  readonly difference: string | null;
  readonly capped: boolean;
}

export interface LinePage {
  readonly lines: readonly LineRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export const LINES_PAGE_SIZE = 100;
/** The most the API gives in one `all=true` read, and so the most a CSV holds. */
export const LINES_ALL_MAX = 20_000;

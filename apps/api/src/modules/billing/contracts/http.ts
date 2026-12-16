/**
 * The HTTP contract of package 67 (settlement of delivery fees with the marketplace), fixed so
 * the API and the panel build in parallel. Wire shapes only: every id is a string, every instant
 * an ISO-8601 UTC string, every date `YYYY-MM-DD` in the Market's time zone (config `timezone`)
 * and every amount a `Minor`: a signed integer in minor units of the statement's `currency` as
 * decimal text (`"-250"`), never a number.
 *
 * Population: `/billing/admin/*` the admin cookie session (`x-csrf-token` on POST). Errors are
 * the platform's `{ statusCode, code, details? }`; every route may also answer 400
 * validation.failed, 403 access.denied without its key and 404 statement.not-found for an
 * unknown or malformed statement id. Every read is `no-store`. Nothing here carries a name,
 * phone or address of a recipient or a courier.
 *
 * The Market's currency and zone decide everything: the same statement in two Markets differs
 * in currency, tax label and period bounds, never in shape.
 */

/** A signed integer in minor units, as decimal text. */
export type Minor = string;

// ---------------------------------------------------------------------------------------------
// Permission keys (platform scope). Seeds: operator holds view and prepare; issue is protected.

/** Read statements, lines and the reconciliation. */
export const STATEMENT_VIEW_KEY = 'billing.statement.view';
/** Prepare (create or refresh) a draft. */
export const STATEMENT_PREPARE_KEY = 'billing.statement.prepare';
/** Issue a statement (protected: Platform Administrator or a custom role). */
export const STATEMENT_ISSUE_KEY = 'billing.statement.issue';

export type StatementPeriodCode = 'week' | 'month';
export type StatementStatusCode = 'draft' | 'issued';
export type FeeKindCode = 'delivery-fee' | 'cancellation-fee' | 'credit' | 'waiting-fee';

// ---------------------------------------------------------------------------------------------
// Statements

/**
 * `GET /billing/admin/statements?merchantId=&status=draft|issued` (billing.statement.view) 200
 * `{ statements: StatementRow[] }`, newest period first, at most 200. A draft's amounts are
 * computed now from the open lines of its period; an issued statement's are fixed.
 */
export interface StatementRow {
  readonly id: string;
  readonly merchantId: string;
  readonly period: StatementPeriodCode;
  /** First day of the period. */
  readonly periodStart: string;
  /** The day after the last (exclusive). */
  readonly periodEnd: string;
  readonly status: StatementStatusCode;
  readonly currency: string;
  /** Fees net of the tax inside them, credits taken off: `gross - tax`. */
  readonly net: Minor;
  /** The tax inside the fees (GST in AU), credits taken off. */
  readonly tax: Minor;
  /** What Drive asks the marketplace to pay: the sum of the lines' amounts. */
  readonly gross: Minor;
  /** Delivery-fee lines plus cancellation-fee lines plus credit lines. */
  readonly lineCount: number;
  /** The checkout fees the marketplace reported for the delivery-fee lines, summed. */
  readonly checkoutTotal: Minor;
  readonly preparedAt: string;
  readonly issuedAt: string | null;
}

/** One tax line of the statement: every kind is always present, in this order. */
export interface GstLine {
  readonly kind: FeeKindCode;
  readonly count: number;
  /** `gross - tax`. */
  readonly net: Minor;
  readonly tax: Minor;
  /** The sum of the lines' amounts (tax included; credits are negative). */
  readonly gross: Minor;
}

/** One ledger line of a statement (also an element of `reconciliation.mismatches`). */
export interface LineRow {
  readonly id: string;
  readonly kind: FeeKindCode;
  readonly deliveryId: string;
  /** The delivery's readable number (`#1042`), when it has one. */
  readonly deliveryNumber: number | null;
  readonly externalReference: string;
  /** The seller (pickup point) as booked, for display. */
  readonly sellerName: string;
  readonly occurredAt: string;
  /** Tax included; a credit is negative. */
  readonly amount: Minor;
  readonly tax: Minor;
  /** `amount - tax`. */
  readonly net: Minor;
  readonly currency: string;
  /** What the marketplace charged its customer (delivery-fee lines); null: not reported. */
  readonly checkoutFee: Minor | null;
  /** `checkoutFee - amount`; null when no checkout fee was reported. */
  readonly difference: Minor | null;
  /** A credit that was cut down to what the delivery's fee still allowed. */
  readonly capped: boolean;
}

/**
 * `GET /billing/admin/statements/:id` (view) 200, and the answer of prepare and issue.
 * `StatementRow` plus the fields below.
 */
export interface StatementDetail extends StatementRow {
  /** The Market's name for the tax (`GST` in AU, `VAT` in ZZ). */
  readonly taxLabel: string;
  readonly gstLines: readonly GstLine[];
  readonly reconciliation: {
    /** The reported checkout fees of the delivery-fee lines, summed (= `checkoutTotal`). */
    readonly checkoutTotal: Minor;
    /** Delivery-fee lines with a reported checkout fee. */
    readonly reportedCount: number;
    /** Delivery-fee lines without one. */
    readonly unreportedCount: number;
    /** The reported checkout fees minus the fees of those same lines. */
    readonly difference: Minor;
    /** Reported lines whose checkout fee differs from the fee, at most 200 (the lines route has all). */
    readonly mismatches: readonly LineRow[];
  };
  readonly credits: {
    readonly count: number;
    /** The credits' amounts summed: zero or negative. */
    readonly total: Minor;
    /** How many of them were cut down to the delivery's fee. */
    readonly capped: number;
  };
  /** Whether the period is over: only then may it be issued (422 `statement.period-open`). */
  readonly periodEnded: boolean;
  /** Send it back as `expectedVersion` when issuing. */
  readonly version: number;
}

/**
 * `POST /billing/admin/statements` (billing.statement.prepare) 200 `StatementDetail`.
 * Body `{ merchantId: <uuid>, period: 'week'|'month', periodStart: 'YYYY-MM-DD' }`. Creates the
 * draft of the period or refreshes it. 422 `statement.bad-period` when `periodStart` is no Monday
 * (week) or no 1st (month); 409 `statement.already-issued` when the period was issued. The
 * period may still be running.
 */
export interface PrepareStatementBody {
  readonly merchantId: string;
  readonly period: StatementPeriodCode;
  readonly periodStart: string;
}

/**
 * `GET /billing/admin/statements/:id/lines?page=1&pageSize=100` or `?all=true` (view) 200.
 * Oldest first (occurred, then id). `pageSize` 1..500 (default 100); `all=true` answers up to
 * 20 000 lines at once (page 1, pageSize 20000) for the CSV. `total` counts every line.
 */
export interface StatementLines {
  readonly lines: readonly LineRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * `POST /billing/admin/statements/:id/issue` (billing.statement.issue, protected, audited) 200
 * `StatementDetail`. Body `{ expectedVersion }`: 409 `statement.version-conflict` when the
 * statement changed since the read. 409 `statement.already-issued`; 422 `statement.period-open`
 * before the period's end. In one unit the open lines up to the period's end join the statement,
 * its totals are fixed and `billing.statement-issued.v1` is published.
 */
export interface IssueStatementBody {
  readonly expectedVersion: number;
}

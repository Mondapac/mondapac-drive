import type { Temporal } from '@mondapac-drive/shared-kernel';
import { FEE_KINDS, type FeeKind, type FeeLine } from './fee-lines';
import { BillingDomainError } from './errors';
import type { PeriodBounds, StatementPeriod } from './periods';

// A statement of a merchant's period: its totals, its tax lines by kind, and the reconciliation
// of the delivery fees with what the marketplace charged its customers at checkout.

export const STATEMENT_STATUSES = ['draft', 'issued'] as const;
export type StatementStatus = (typeof STATEMENT_STATUSES)[number];

export interface Statement {
  readonly id: string;
  readonly merchantId: string;
  readonly period: StatementPeriod;
  readonly periodStart: Temporal.PlainDate;
  readonly periodEnd: Temporal.PlainDate;
  readonly status: StatementStatus;
  readonly currency: string;
  readonly net: bigint;
  readonly tax: bigint;
  readonly gross: bigint;
  readonly checkoutTotal: bigint;
  readonly checkoutReportedCount: number;
  readonly lineCount: number;
  readonly preparedBy: string;
  readonly preparedAt: Temporal.Instant;
  readonly issuedBy: string | null;
  readonly issuedAt: Temporal.Instant | null;
  readonly version: number;
}

/** What the ledger sums to for one kind of line. */
export interface KindTotals {
  readonly kind: FeeKind;
  readonly count: number;
  /** The sum of `amount`: tax included, a credit negative. */
  readonly gross: bigint;
  readonly tax: bigint;
  /** Credits cut down to the fee. */
  readonly capped: number;
}

/** A tax line of the statement: gross is the sum of the lines' amounts, net is gross minus tax. */
export interface GstLine {
  readonly kind: FeeKind;
  readonly count: number;
  readonly net: bigint;
  readonly tax: bigint;
  readonly gross: bigint;
}

export interface StatementTotals {
  readonly lineCount: number;
  readonly net: bigint;
  readonly tax: bigint;
  readonly gross: bigint;
  /** Every kind, in the order of {@link FEE_KINDS}, also when it has no line. */
  readonly gstLines: readonly GstLine[];
  readonly credits: { readonly count: number; readonly total: bigint; readonly capped: number };
}

/** The totals of a statement from what each kind of line sums to. Pure. */
export function statementTotals(byKind: readonly KindTotals[]): StatementTotals {
  const gstLines: GstLine[] = FEE_KINDS.map((kind) => {
    const found = byKind.find((totals) => totals.kind === kind);
    const gross = found?.gross ?? 0n;
    const tax = found?.tax ?? 0n;
    return { kind, count: found?.count ?? 0, net: gross - tax, tax, gross };
  });
  const gross = gstLines.reduce((sum, line) => sum + line.gross, 0n);
  const tax = gstLines.reduce((sum, line) => sum + line.tax, 0n);
  const credit = byKind.find((totals) => totals.kind === 'credit');
  return {
    lineCount: gstLines.reduce((sum, line) => sum + line.count, 0),
    net: gross - tax,
    tax,
    gross,
    gstLines,
    credits: { count: credit?.count ?? 0, total: credit?.gross ?? 0n, capped: credit?.capped ?? 0 },
  };
}

/** The most mismatches the statement's detail lists (the lines route has them all). */
export const MAX_DETAIL_MISMATCHES = 200;

export interface Reconciliation {
  /** The sum of the checkout fees the marketplace reported on the delivery-fee lines. */
  readonly checkoutTotal: bigint;
  /** Delivery-fee lines with a reported checkout fee. */
  readonly reportedCount: number;
  /** Delivery-fee lines without one. */
  readonly unreportedCount: number;
  /** The reported checkout fees minus the fees of those same lines. */
  readonly difference: bigint;
  /** The reported lines whose checkout fee differs from the fee, in line order (cut at `limit`). */
  readonly mismatches: readonly FeeLine[];
  /** All of them, before the cut. */
  readonly mismatchCount: number;
}

/**
 * The reconciliation of the delivery-fee lines of a statement: `reported` are the delivery-fee
 * lines that carry a checkout fee, in the order to list, and `deliveryFeeCount` is how many
 * delivery-fee lines the statement has. A line's `difference` is its checkout fee minus its amount.
 */
export function reconcile(
  reported: readonly FeeLine[],
  deliveryFeeCount: number,
  limit: number = MAX_DETAIL_MISMATCHES,
): Reconciliation {
  let checkoutTotal = 0n;
  let reportedFees = 0n;
  let reportedCount = 0;
  const mismatches: FeeLine[] = [];
  let mismatchCount = 0;
  for (const line of reported) {
    if (line.kind !== 'delivery-fee' || line.checkoutFee === null) continue;
    reportedCount += 1;
    checkoutTotal += line.checkoutFee;
    reportedFees += line.amount;
    if (line.checkoutFee !== line.amount) {
      mismatchCount += 1;
      if (mismatches.length < limit) mismatches.push(line);
    }
  }
  return {
    checkoutTotal,
    reportedCount,
    unreportedCount: Math.max(0, deliveryFeeCount - reportedCount),
    difference: checkoutTotal - reportedFees,
    mismatches,
    mismatchCount,
  };
}

/** A line's checkout fee minus its amount; null when no checkout fee was reported. */
export function lineDifference(line: Pick<FeeLine, 'checkoutFee' | 'amount'>): bigint | null {
  return line.checkoutFee === null ? null : line.checkoutFee - line.amount;
}

/** A new draft of a merchant's period, as prepared now. */
export function newDraft(input: {
  readonly id: string;
  readonly merchantId: string;
  readonly bounds: PeriodBounds;
  readonly currency: string;
  readonly totals: StatementTotals;
  readonly checkout: Pick<Reconciliation, 'checkoutTotal' | 'reportedCount'>;
  readonly preparedBy: string;
  readonly preparedAt: Temporal.Instant;
}): Statement {
  return {
    id: input.id,
    merchantId: input.merchantId,
    period: input.bounds.period,
    periodStart: input.bounds.start,
    periodEnd: input.bounds.end,
    status: 'draft',
    currency: input.currency,
    net: input.totals.net,
    tax: input.totals.tax,
    gross: input.totals.gross,
    checkoutTotal: input.checkout.checkoutTotal,
    checkoutReportedCount: input.checkout.reportedCount,
    lineCount: input.totals.lineCount,
    preparedBy: input.preparedBy,
    preparedAt: input.preparedAt,
    issuedBy: null,
    issuedAt: null,
    version: 1,
  };
}

/** A draft refreshed with new totals: a new version, prepared now by the admin. */
export function refreshed(
  draft: Statement,
  totals: StatementTotals,
  checkout: Pick<Reconciliation, 'checkoutTotal' | 'reportedCount'>,
  preparedBy: string,
  preparedAt: Temporal.Instant,
): Statement {
  assertDraft(draft);
  return {
    ...draft,
    net: totals.net,
    tax: totals.tax,
    gross: totals.gross,
    checkoutTotal: checkout.checkoutTotal,
    checkoutReportedCount: checkout.reportedCount,
    lineCount: totals.lineCount,
    preparedBy,
    preparedAt,
    version: draft.version + 1,
  };
}

/** A draft issued with its final totals: the lines are fixed, a new version. */
export function issued(
  draft: Statement,
  totals: StatementTotals,
  checkout: Pick<Reconciliation, 'checkoutTotal' | 'reportedCount'>,
  issuedBy: string,
  issuedAt: Temporal.Instant,
): Statement {
  return {
    ...refreshed(draft, totals, checkout, draft.preparedBy, draft.preparedAt),
    status: 'issued',
    issuedBy,
    issuedAt,
  };
}

/** An issued statement is closed: `statement.already-issued`. */
export function assertDraft(statement: Pick<Statement, 'status'>): void {
  if (statement.status !== 'draft') {
    throw new BillingDomainError(
      'statement.already-issued',
      'The statement was issued; its lines are fixed',
    );
  }
}

/** The version rule of an issue: the panel's read must still be the stored statement. */
export function assertVersion(statement: Pick<Statement, 'version'>, expected: number): void {
  if (statement.version !== expected) {
    throw new BillingDomainError(
      'statement.version-conflict',
      'The statement changed meanwhile; read it again',
    );
  }
}

/** A statement of a period that has not ended cannot be issued: `statement.period-open`. */
export function assertPeriodEnded(ended: boolean): void {
  if (!ended) {
    throw new BillingDomainError('statement.period-open', 'The period has not ended yet');
  }
}

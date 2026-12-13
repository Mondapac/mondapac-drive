import type { MarketContext } from '@mondapac-drive/shared-kernel';
import { periodBounds, periodEndInstant, type PeriodBounds } from '../domain/periods';
import {
  reconcile,
  statementTotals,
  type Reconciliation,
  type Statement,
  type StatementTotals,
} from '../domain/statement';
import type { FeeLineRepository, LineSelector } from './ports';

/** The most delivery-fee lines one reconciliation reads. */
export const MAX_RECONCILED_LINES = 20_000;

/** The bounds of a stored statement. */
export function boundsOf(statement: Statement): PeriodBounds {
  return periodBounds(statement.period, statement.periodStart);
}

/** The lines a statement is made of: those it issued, or the open ones a draft would take. */
export function selectorOf(statement: Statement, timezone: string): LineSelector {
  if (statement.status === 'issued') return { kind: 'statement', statementId: statement.id };
  return {
    kind: 'open',
    merchantId: statement.merchantId,
    before: periodEndInstant(boundsOf(statement), timezone),
    currency: statement.currency,
  };
}

export interface StatementSummary {
  readonly totals: StatementTotals;
  readonly reconciliation: Reconciliation;
}

/** The totals and reconciliation of the selected lines (computed now). */
export async function summarise(
  lines: FeeLineRepository,
  market: MarketContext,
  selector: LineSelector,
): Promise<StatementSummary> {
  const byKind = await lines.totals(market, selector);
  const totals = statementTotals(byKind);
  const reported = await lines.reportedFees(market, selector, MAX_RECONCILED_LINES);
  const deliveryFees = totals.gstLines.find((line) => line.kind === 'delivery-fee')?.count ?? 0;
  return { totals, reconciliation: reconcile(reported, deliveryFees) };
}

/** A draft with the totals of the lines it would take now; an issued statement as stored. */
export async function withLiveTotals(
  lines: FeeLineRepository,
  market: MarketContext,
  statement: Statement,
  timezone: string,
): Promise<{ statement: Statement; summary: StatementSummary }> {
  const summary = await summarise(lines, market, selectorOf(statement, timezone));
  if (statement.status === 'issued') return { statement, summary };
  return {
    statement: {
      ...statement,
      net: summary.totals.net,
      tax: summary.totals.tax,
      gross: summary.totals.gross,
      lineCount: summary.totals.lineCount,
      checkoutTotal: summary.reconciliation.checkoutTotal,
      checkoutReportedCount: summary.reconciliation.reportedCount,
    },
    summary,
  };
}

/**
 * A draft with the totals of the lines it would take now, from grouped totals only (two
 * aggregate reads, no line loaded): what the statement list shows per draft. An issued statement
 * is returned as stored.
 */
export async function withLiveHeadline(
  lines: FeeLineRepository,
  market: MarketContext,
  statement: Statement,
  timezone: string,
): Promise<Statement> {
  if (statement.status === 'issued') return statement;
  const selector = selectorOf(statement, timezone);
  const totals = statementTotals(await lines.totals(market, selector));
  const reported = await lines.reportedTotals(market, selector);
  return {
    ...statement,
    net: totals.net,
    tax: totals.tax,
    gross: totals.gross,
    lineCount: totals.lineCount,
    checkoutTotal: reported.checkoutTotal,
    checkoutReportedCount: reported.count,
  };
}

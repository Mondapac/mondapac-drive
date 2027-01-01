import { addMoney, money, Temporal, type Money } from '@mondapac-drive/shared-kernel';
import { PayoutsDomainError } from './errors';
import type { LedgerEntry } from './ledger';
import type { Engagement } from './payee';

// Earnings statements (handoff 97): a week or a tax year of one courier's ledger, totalled the
// way a tax return reads it. A contractor (AU: an ABN holder) sees gross pay, the GST collected
// on it, fees and what was paid out; an employee sees deliveries and tips only, because wages
// come through payroll and are not in this ledger.

export const STATEMENT_PERIODS = ['week', 'year'] as const;
export type StatementPeriodKind = (typeof STATEMENT_PERIODS)[number];

export interface StatementPeriod {
  readonly kind: StatementPeriodKind;
  /** The local first day, and the first day after the period. */
  readonly firstDay: Temporal.PlainDate;
  readonly endDay: Temporal.PlainDate;
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/**
 * The period of `kind` that holds the local day `day`: its ISO week (from Monday), or the tax
 * year that starts on the first of `taxYearStartMonth` (AU: 1 July to 30 June).
 */
export function statementPeriod(
  kind: StatementPeriodKind,
  day: Temporal.PlainDate,
  timezone: string,
  taxYearStartMonth: number,
): StatementPeriod {
  if (!Number.isInteger(taxYearStartMonth) || taxYearStartMonth < 1 || taxYearStartMonth > 12) {
    throw new PayoutsDomainError('statement.invalid-year-start', 'A tax year starts in month 1-12');
  }
  let firstDay: Temporal.PlainDate;
  let endDay: Temporal.PlainDate;
  if (kind === 'week') {
    firstDay = day.subtract({ days: day.dayOfWeek - 1 });
    endDay = firstDay.add({ weeks: 1 });
  } else {
    const year = day.month >= taxYearStartMonth ? day.year : day.year - 1;
    firstDay = Temporal.PlainDate.from({ year, month: taxYearStartMonth, day: 1 });
    endDay = firstDay.add({ years: 1 });
  }
  const start = (date: Temporal.PlainDate) =>
    date.toZonedDateTime({ timeZone: timezone }).toInstant();
  return { kind, firstDay, endDay, from: start(firstDay), to: start(endDay) };
}

/** A statement's totals. `earned` is gross pay before tax; every amount is in one currency. */
export interface StatementTotals {
  /** Delivery pay (base, distance, cold chain, waiting, boost), before tax. */
  readonly deliveryPay: Money;
  readonly tips: Money;
  /** Bonuses, corrections and other adjustments by operators, before tax. */
  readonly adjustments: Money;
  /** Deliveries reversed after they were paid (a negative amount). */
  readonly reversed: Money;
  /** Gross pay: every credit above together, before tax. */
  readonly gross: Money;
  /** The tax (AU: GST) collected on the gross, for a registered contractor. */
  readonly tax: Money;
  /** Cash-out fees (a negative amount). */
  readonly fees: Money;
  /** What runs and cash-outs paid out (a negative amount), net of any given back. */
  readonly paidOut: Money;
}

/** The totals of a period's ledger entries, all in `currency`. */
export function statementTotals(
  entries: readonly LedgerEntry[],
  currency: string,
): StatementTotals {
  const zero = money(0n, currency);
  const sums = {
    deliveryPay: zero,
    tips: zero,
    adjustments: zero,
    reversed: zero,
    tax: zero,
    fees: zero,
    paidOut: zero,
  };
  for (const entry of entries) {
    if (entry.amount.currency !== currency) {
      throw new PayoutsDomainError('payouts.currency-mismatch', 'A statement has one currency');
    }
    // A run's or a cash-out's own entries (debits and what was given back) carry its id.
    const payout = entry.payoutLineId !== undefined;
    if (
      entry.kind === 'fee' ||
      (entry.kind === 'reversal' && entry.reason === 'instant-fee-refund')
    ) {
      sums.fees = addMoney(sums.fees, entry.amount);
      continue;
    }
    if (payout) {
      sums.paidOut = addMoney(sums.paidOut, addMoney(entry.amount, entry.tax));
      continue;
    }
    sums.tax = addMoney(sums.tax, entry.tax);
    if (entry.kind === 'earning') sums.deliveryPay = addMoney(sums.deliveryPay, entry.amount);
    else if (entry.kind === 'tip') sums.tips = addMoney(sums.tips, entry.amount);
    else if (entry.kind === 'adjustment') {
      sums.adjustments = addMoney(sums.adjustments, entry.amount);
    } else sums.reversed = addMoney(sums.reversed, entry.amount);
  }
  const gross = [sums.deliveryPay, sums.tips, sums.adjustments, sums.reversed].reduce(addMoney);
  return { ...sums, gross };
}

/** Whether a courier's statement shows pay (a contractor) or deliveries and tips (an employee). */
export function statementView(engagement: Engagement): 'contractor' | 'employee' {
  return engagement === 'employee' ? 'employee' : 'contractor';
}

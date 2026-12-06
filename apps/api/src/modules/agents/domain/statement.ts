import { addMoney, money, type Id, type Money, type Temporal } from '@mondapac-drive/shared-kernel';
import type { CommissionLine } from './commission';
import { AgentsDomainError } from './errors';
import type { Period } from './periods';

export const STATEMENT_STATUSES = ['accrued', 'approved', 'paid'] as const;
export type StatementStatus = (typeof STATEMENT_STATUSES)[number];

/**
 * The commission lines of one agent gathered when a period was closed: `accrued`, then
 * `approved` by an admin, then `paid` once the money left (outside Drive until payouts takes
 * agents).
 */
export interface Statement {
  readonly id: Id<'Statement'>;
  readonly agentId: Id<'Agent'>;
  readonly period: Period;
  readonly total: Money;
  readonly lineCount: number;
  readonly status: StatementStatus;
  readonly createdAt: Temporal.Instant;
  readonly createdByAccountId: string;
  readonly approvedAt: Temporal.Instant | null;
  readonly approvedByAccountId: string | null;
  readonly paidAt: Temporal.Instant | null;
  readonly paidByAccountId: string | null;
  readonly paymentReference: string | null;
  readonly version: number;
}

/** The sum of the lines' commissions, in `currency`. */
export function totalOf(lines: readonly CommissionLine[], currency: string): Money {
  return lines.reduce((sum, line) => addMoney(sum, line.commission), money(0n, currency));
}

/**
 * The statement of one agent's open lines, or null when their total is zero or less: the lines
 * then wait for a later period, so no statement ever asks to pay a negative amount.
 */
export function draftStatement(input: {
  readonly id: Id<'Statement'>;
  readonly agentId: Id<'Agent'>;
  readonly period: Period;
  readonly lines: readonly CommissionLine[];
  readonly currency: string;
  readonly byAccountId: string;
  readonly now: Temporal.Instant;
}): Statement | null {
  if (input.lines.length === 0) return null;
  const total = totalOf(input.lines, input.currency);
  if (total.amount <= 0n) return null;
  return {
    id: input.id,
    agentId: input.agentId,
    period: input.period,
    total,
    lineCount: input.lines.length,
    status: 'accrued',
    createdAt: input.now,
    createdByAccountId: input.byAccountId,
    approvedAt: null,
    approvedByAccountId: null,
    paidAt: null,
    paidByAccountId: null,
    paymentReference: null,
    version: 1,
  };
}

/** accrued -> approved. */
export function approve(
  statement: Statement,
  byAccountId: string,
  now: Temporal.Instant,
): Statement {
  if (statement.status !== 'accrued') {
    throw new AgentsDomainError('agents.statement-state', 'Only an accrued statement is approved');
  }
  return {
    ...statement,
    status: 'approved',
    approvedAt: now,
    approvedByAccountId: byAccountId,
    version: statement.version + 1,
  };
}

const PAYMENT_REFERENCE = /^[A-Za-z0-9 ._:/#-]{1,100}$/;

/** approved -> paid, with the reference of the transfer that paid it (a bank or provider id). */
export function markPaid(
  statement: Statement,
  paymentReference: unknown,
  byAccountId: string,
  now: Temporal.Instant,
): Statement {
  if (typeof paymentReference !== 'string' || !PAYMENT_REFERENCE.test(paymentReference.trim())) {
    throw new AgentsDomainError(
      'validation.failed',
      'paymentReference must be 1 to 100 letters, digits, spaces or ._:/#-',
    );
  }
  if (statement.status !== 'approved') {
    throw new AgentsDomainError('agents.statement-state', 'Only an approved statement is paid');
  }
  return {
    ...statement,
    status: 'paid',
    paidAt: now,
    paidByAccountId: byAccountId,
    paymentReference: paymentReference.trim(),
    version: statement.version + 1,
  };
}

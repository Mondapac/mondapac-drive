import { addMoney, money, type Id, type Money, type Temporal } from '@mondapac-drive/shared-kernel';
import type { CommissionLine } from './commission';
import { AgentsDomainError } from './errors';
import type { Period } from './periods';

export const STATEMENT_STATUSES = ['accrued', 'approved', 'paid'] as const;
export type StatementStatus = (typeof STATEMENT_STATUSES)[number];

/**
 * The commission lines of one agent gathered when a period was closed: `accrued`, then
 * `approved` by an admin, then `paid` once the Stripe Connect transfer to the agent's account
 * was made (its id is the payment reference). A failed attempt leaves it approved with
 * `payoutError`, until a retry pays it.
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
  /** Why the last payment attempt failed (a code), null when none failed since approval. */
  readonly payoutError: string | null;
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
    payoutError: null,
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

const TRANSFER_ID = /^[A-Za-z0-9_]{1,100}$/;
const ERROR_CODE = /^[a-z0-9._-]{1,64}$/;

/**
 * approved -> paid, by the provider's transfer `transferId`; `byAccountId` is the admin whose
 * approval or retry made it.
 */
export function paidByTransfer(
  statement: Statement,
  transferId: string,
  byAccountId: string,
  now: Temporal.Instant,
): Statement {
  if (!TRANSFER_ID.test(transferId)) {
    throw new AgentsDomainError('validation.failed', 'A transfer id is malformed');
  }
  if (statement.status !== 'approved') {
    throw new AgentsDomainError('agents.statement-state', 'Only an approved statement is paid');
  }
  return {
    ...statement,
    status: 'paid',
    paidAt: now,
    paidByAccountId: byAccountId,
    paymentReference: transferId,
    payoutError: null,
    version: statement.version + 1,
  };
}

/** An approved statement whose payment attempt failed with `code`: it stays approved. */
export function payoutFailed(statement: Statement, code: string): Statement {
  if (statement.status !== 'approved') {
    throw new AgentsDomainError('agents.statement-state', 'Only an approved statement is paid');
  }
  return {
    ...statement,
    payoutError: ERROR_CODE.test(code) ? code : 'agents.payout-failed',
    version: statement.version + 1,
  };
}

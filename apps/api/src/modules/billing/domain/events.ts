import {
  defineEvent,
  eventField,
  type Id,
  type PendingEvent,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { FEE_KINDS, type FeeLine } from './fee-lines';
import { STATEMENT_PERIODS } from './periods';
import type { Statement } from './statement';

// The facts billing publishes through its outbox: ids and codes only, never an amount.

/** A statement was issued: its lines are fixed and the period is closed for them. */
export const STATEMENT_ISSUED = defineEvent({
  type: 'billing.statement-issued.v1',
  aggregateType: 'statement',
  payload: {
    statementId: eventField.id(),
    merchantId: eventField.id(),
    period: eventField.enumOf(STATEMENT_PERIODS),
    periodStart: eventField.instant(),
    periodEnd: eventField.instant(),
  },
});

/**
 * A fee line was recorded for a delivery (package 109): a delivery fee, a waiting fee, a
 * cancellation fee or a credit. Written in the unit that inserts the line, so every line of the
 * ledger is announced exactly when it exists; notifications reads its amounts through billing's
 * system read and tells the merchant (`delivery.fee-line-recorded`). Ids and the kind only.
 */
export const FEE_LINE_RECORDED = defineEvent({
  type: 'billing.fee-line-recorded.v1',
  aggregateType: 'fee-line',
  payload: {
    feeLineId: eventField.id(),
    deliveryId: eventField.id(),
    merchantId: eventField.id(),
    kind: eventField.enumOf(FEE_KINDS),
  },
});

export const BILLING_EVENTS = [STATEMENT_ISSUED, FEE_LINE_RECORDED] as const;

/** The event of a line just recorded: the line is its own aggregate, at version 1. */
export function feeLineRecordedEvent(line: FeeLine): PendingEvent {
  return FEE_LINE_RECORDED.record({
    aggregateId: line.id as Id,
    aggregateVersion: 1,
    occurredAt: line.createdAt,
    payload: {
      feeLineId: line.id as Id,
      deliveryId: line.deliveryId as Id,
      merchantId: line.merchantId as Id,
      kind: line.kind,
    },
  });
}

/** The event of an issued statement; the period's bounds as instants in the Market's zone. */
export function statementIssuedEvent(
  statement: Statement,
  issuedAt: Temporal.Instant,
  bounds: { readonly start: Temporal.Instant; readonly end: Temporal.Instant },
): PendingEvent {
  return STATEMENT_ISSUED.record({
    aggregateId: statement.id as Id,
    aggregateVersion: statement.version,
    occurredAt: issuedAt,
    payload: {
      statementId: statement.id as Id,
      merchantId: statement.merchantId as Id,
      period: statement.period,
      periodStart: bounds.start,
      periodEnd: bounds.end,
    },
  });
}

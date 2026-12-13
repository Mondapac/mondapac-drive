import {
  defineEvent,
  eventField,
  type Id,
  type PendingEvent,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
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

export const BILLING_EVENTS = [STATEMENT_ISSUED] as const;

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

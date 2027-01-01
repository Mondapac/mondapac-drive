import { defineEvent, eventField, type Id, type PendingEvent } from '@mondapac-drive/shared-kernel';
import { REQUEST_KINDS, type Problem, type WindowRequest } from './feedback';
import { RECIPIENT_PROBLEM_TYPES } from './settings';

// The facts feedback publishes through its outbox (handoff 95): ids, codes and times only, never
// the recipient's words. Notifications sends a request for a new window to the merchant as the
// `delivery.recipient-request` webhook; incidents (handoff 92) may open an incident from a problem.

/** The recipient asked for a new window (reschedule before pickup, redelivery after a failure). */
export const RECIPIENT_REQUEST_MADE = defineEvent({
  type: 'feedback.recipient-request-made.v1',
  aggregateType: 'feedback-request',
  payload: {
    requestId: eventField.id(),
    deliveryId: eventField.id(),
    merchantId: eventField.id(),
    kind: eventField.enumOf(REQUEST_KINDS),
    windowStart: eventField.instant(),
    windowEnd: eventField.instant(),
  },
});

/** The recipient reported a problem on the tracking page. */
export const PROBLEM_REPORTED = defineEvent({
  type: 'feedback.problem-reported.v1',
  aggregateType: 'feedback-problem',
  payload: {
    problemId: eventField.id(),
    deliveryId: eventField.id(),
    merchantId: eventField.id(),
    type: eventField.enumOf(RECIPIENT_PROBLEM_TYPES),
  },
});

export const FEEDBACK_EVENTS = [RECIPIENT_REQUEST_MADE, PROBLEM_REPORTED] as const;

export function requestMadeEvent(request: WindowRequest): PendingEvent {
  return RECIPIENT_REQUEST_MADE.record({
    aggregateId: request.id,
    aggregateVersion: 1,
    occurredAt: request.createdAt,
    payload: {
      requestId: request.id,
      deliveryId: request.deliveryId as Id,
      merchantId: request.merchantId as Id,
      kind: request.kind,
      windowStart: request.windowStart,
      windowEnd: request.windowEnd,
    },
  });
}

export function problemReportedEvent(problem: Problem): PendingEvent {
  return PROBLEM_REPORTED.record({
    aggregateId: problem.id,
    aggregateVersion: 1,
    occurredAt: problem.createdAt,
    payload: {
      problemId: problem.id,
      deliveryId: problem.deliveryId as Id,
      merchantId: problem.merchantId as Id,
      type: problem.type,
    },
  });
}

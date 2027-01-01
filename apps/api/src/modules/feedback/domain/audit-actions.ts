import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';

// What feedback audits (handoff 95): a person closing the review of a low rating, a problem
// report or a request for a new window. Ids, codes and counts only: no comment or note.

export const reviewClosed = defineAuditAction({
  action: 'feedback.review.closed',
  targetType: 'feedback.rating',
  actors: ['authenticated'],
  after: { score: auditField.integer() },
});

export const problemClosed = defineAuditAction({
  action: 'feedback.problem.closed',
  targetType: 'feedback.problem',
  actors: ['authenticated'],
});

export const requestClosed = defineAuditAction({
  action: 'feedback.request.closed',
  targetType: 'feedback.request',
  actors: ['authenticated'],
  after: { outcome: auditField.enumOf(['done', 'declined']) },
});

export const FEEDBACK_AUDIT_ACTIONS = [reviewClosed, problemClosed, requestClosed] as const;

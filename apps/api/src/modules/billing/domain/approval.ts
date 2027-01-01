import type { Temporal } from '@mondapac-drive/shared-kernel';
import { BillingDomainError } from './errors';

// A money change that takes two admins (package 105, owner rule 3): one asks, another approves
// or rejects; the one who asked may withdraw. Approving runs the change.

export const APPROVAL_KINDS = ['refund', 'account-terms', 'mark-paid'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface PaymentApproval {
  readonly id: string;
  readonly kind: ApprovalKind;
  readonly merchantId: string;
  /** The charge (refund), account (terms) or statement (mark-paid) it changes. */
  readonly targetId: string;
  /** What the change is, as the kind reads it: amounts as decimal text. */
  readonly payload: Readonly<Record<string, string | number | boolean>>;
  readonly reason: string;
  readonly status: ApprovalStatus;
  readonly requestedBy: string;
  readonly requestedAt: Temporal.Instant;
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionNote: string | null;
  readonly version: number;
}

function assertPending(approval: PaymentApproval): void {
  if (approval.status !== 'pending') {
    throw new BillingDomainError('approval.not-pending', 'The request was already decided');
  }
}

export function decided(
  approval: PaymentApproval,
  decision: 'approved' | 'rejected',
  admin: string,
  note: string | null,
  now: Temporal.Instant,
): PaymentApproval {
  assertPending(approval);
  if (approval.requestedBy === admin) {
    throw new BillingDomainError('approval.same-admin', 'Another admin must decide this request');
  }
  return {
    ...approval,
    status: decision,
    decidedBy: admin,
    decidedAt: now,
    decisionNote: note,
    version: approval.version + 1,
  };
}

export function withdrawn(
  approval: PaymentApproval,
  admin: string,
  now: Temporal.Instant,
): PaymentApproval {
  assertPending(approval);
  if (approval.requestedBy !== admin) {
    throw new BillingDomainError('approval.not-yours', 'Only the admin who asked may withdraw it');
  }
  return {
    ...approval,
    status: 'withdrawn',
    decidedBy: admin,
    decidedAt: now,
    version: approval.version + 1,
  };
}

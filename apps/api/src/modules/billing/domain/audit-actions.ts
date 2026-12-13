import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { STATEMENT_PERIODS } from './periods';

// What billing audits (platform/audit): an admin preparing a statement and issuing one. Target:
// the statement. No amount is audited (the audit's money kind is above zero only); the
// statement itself holds them.

const TARGET = 'billing.statement';

const AFTER = {
  merchantId: auditField.id(),
  period: auditField.enumOf(STATEMENT_PERIODS),
  periodStart: auditField.instant(),
  lineCount: auditField.integer(),
  version: auditField.integer(),
};

/** An admin prepared (created or refreshed) a draft statement. */
export const statementPreparedAudit = defineAuditAction({
  action: 'billing.statement.prepared',
  targetType: TARGET,
  actors: ['authenticated'],
  after: AFTER,
});

/** An admin issued a statement: its lines are fixed. */
export const statementIssuedAudit = defineAuditAction({
  action: 'billing.statement.issued',
  targetType: TARGET,
  actors: ['authenticated'],
  after: AFTER,
});

export const BILLING_AUDIT_ACTIONS = [statementPreparedAudit, statementIssuedAudit] as const;

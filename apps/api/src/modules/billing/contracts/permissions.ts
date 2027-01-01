import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of billing (package 67), pushed into the permission registry at
// bootstrap. Statements are the operators' (platform scope). Issuing one fixes the amounts the
// marketplace is asked to pay, so it is protected: the Platform Administrator, or a custom role
// it grants.

/** Read statements, their lines and the reconciliation. */
export const STATEMENT_VIEW = definePermission('billing', {
  key: 'billing.statement.view',
  scope: 'platform',
  protected: false,
});

/** Prepare (create or refresh) a draft statement for a period. */
export const STATEMENT_PREPARE = definePermission('billing', {
  key: 'billing.statement.prepare',
  scope: 'platform',
  protected: false,
});

/** Issue a statement: its lines are fixed and the period closes for them. */
export const STATEMENT_ISSUE = definePermission('billing', {
  key: 'billing.statement.issue',
  scope: 'platform',
  protected: true,
});

/**
 * A merchant reads its own fee lines and each delivery's total (package 109): Drive computes
 * every delivery cost and the merchant learns them from here and from the fee-line webhook.
 */
export const FEE_LINE_VIEW = definePermission('billing', {
  key: 'billing.fee-line.view',
  scope: 'merchant',
  protected: false,
});

// Payment gateways (package 105).

/** Read merchants' payment accounts, methods, charges, wallets and approvals. */
export const PAYMENT_VIEW = definePermission('billing', {
  key: 'billing.payment.view',
  scope: 'platform',
  protected: false,
});

/** Open an account, start adding or remove a method, set the default, hold or release credit. */
export const PAYMENT_MANAGE = definePermission('billing', {
  key: 'billing.payment.manage',
  scope: 'platform',
  protected: false,
});

/** Charge a merchant now: a statement or a wallet top-up. Moves money: protected. */
export const PAYMENT_CHARGE = definePermission('billing', {
  key: 'billing.payment.charge',
  scope: 'platform',
  protected: true,
});

/**
 * Ask for and decide the two-admin money changes: refunds, account terms, a statement paid
 * outside Drive. The asker never decides their own request. Protected.
 */
export const PAYMENT_APPROVE = definePermission('billing', {
  key: 'billing.payment.approve',
  scope: 'platform',
  protected: true,
});

/** Every permission billing declares, for its module's registration. */
export const BILLING_PERMISSIONS = declarePermissions('billing', [
  STATEMENT_VIEW,
  STATEMENT_PREPARE,
  STATEMENT_ISSUE,
  FEE_LINE_VIEW,
  PAYMENT_VIEW,
  PAYMENT_MANAGE,
  PAYMENT_CHARGE,
  PAYMENT_APPROVE,
]);

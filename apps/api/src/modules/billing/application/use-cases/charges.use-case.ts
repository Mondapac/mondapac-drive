import type { Temporal } from '@mondapac-drive/shared-kernel';
import {
  err,
  money,
  ok,
  type CallContext,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  GATEWAY_IDS,
  UUID,
  type GatewayId,
  type PaymentEvent,
  type SavedMethod,
} from '../../../../platform/payments/payment-gateway';
import { PAYMENT_APPROVE, PAYMENT_CHARGE, PAYMENT_VIEW } from '../../contracts/permissions';
import {
  decided,
  withdrawn,
  type ApprovalStatus,
  type PaymentApproval,
} from '../../domain/approval';
import {
  afterReport,
  cancelled,
  OPEN_CHARGE_STATUSES,
  paidByEarlierTry,
  reportsCurrentTry,
  refundable,
  type Charge,
  type ChargeStatus,
  type Refund,
} from '../../domain/charge';
import { oneOffPaymentEvent, overpaymentDetectedEvent } from '../../domain/payment-events';
import {
  PAYMENT_TERMS,
  withTerms,
  type PaymentAccount,
  type PaymentTerms,
} from '../../domain/payment-account';
import {
  approvalDecidedAudit,
  approvalRequestedAudit,
  chargeRequestedAudit,
} from '../../domain/payment-audit-actions';
import type { Statement } from '../../domain/statement';
import { adminOf, isSystem } from '../callers';
import {
  ACCESS_DENIED,
  refusingBrokenRules,
  STATEMENT_NOT_FOUND,
  type BillingFailure,
} from '../failure';
import type { MarketPaymentSettings, PaymentsDependencies } from '../payments-ports';
import {
  ACCOUNT_NOT_FOUND,
  afterSettled,
  allowedKinds,
  APPROVAL_NOT_FOUND,
  CHARGE_NOT_FOUND,
  reviewAccount,
  syncMethods,
  tryCharge,
  unitValue,
} from '../payments-support';

// Charges, refunds and the two-admin money changes (package 105, the "charges" of handoff 105):
// an issued statement is charged automatically (postpaid, by the Market's schedule and retries)
// or taken from the wallet (prepaid); admins charge one now or top up a wallet; refunds, terms
// and a statement paid outside Drive wait for a second admin. The gateway is never called inside
// a unit of work.

export const MAX_CHARGE_ROWS = 200;
export const MAX_APPROVAL_ROWS = 200;
/** Charges tried per job run per Market. */
const DUE_BATCH = 25;
/** A try left `sending` this long is taken again (its process died): same idempotency key. */
const STUCK_MINUTES = 10;
/** A charge `processing` this long is asked about (its webhook may be lost). */
const PROCESSING_CHECK_HOURS = 6;
/** Accounts reviewed per job run per Market. */
const REVIEW_BATCH = 100;
/** Handled webhook events kept this long (redeliveries come within days). */
const PROVIDER_EVENT_DAYS = 90;

const minor = (amount: bigint): string => amount.toString();

function refused(code: string, message: string): BillingFailure {
  return { code, message };
}

const NO_METHOD = refused('payments.no-method', 'The merchant has no saved method to charge');
const ALREADY_CHARGING = refused(
  'payments.already-charging',
  'The statement already has a charge in progress or paid',
);
const NOT_ISSUED = refused('payments.statement-not-issued', 'Only an issued statement is charged');
const NOTHING_DUE = refused('payments.nothing-due', 'The statement has nothing to pay');

// ---------------------------------------------------------------------------------------------
// Reads

export interface ChargeListInput {
  readonly merchantId?: string;
  readonly status?: ChargeStatus;
  /** Only charges paid a second time (the extra payment to refund at the provider). */
  readonly overpaid?: boolean;
}

/** Charges of the Market, newest first (at most 200). Rule `[billing.payment.view]`. */
export class ListCharges extends UseCase<ChargeListInput, readonly Charge[], BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-charges',
    rule: { kind: 'permissions', allOf: [PAYMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChargeListInput) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<readonly Charge[], BillingFailure>> =>
        ok(
          await this.deps.payments.charges(market, {
            ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(input.overpaid === true ? { overpaid: true } : {}),
            limit: MAX_CHARGE_ROWS,
          }),
        ),
      { readOnly: true },
    );
  }
}

export interface ApprovalListInput {
  readonly status?: ApprovalStatus;
  readonly merchantId?: string;
}

/** The two-admin requests, newest first (at most 200). Rule `[billing.payment.view]`. */
export class ListPaymentApprovals extends UseCase<
  ApprovalListInput,
  readonly PaymentApproval[],
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-payment-approvals',
    rule: { kind: 'permissions', allOf: [PAYMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ApprovalListInput) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<readonly PaymentApproval[], BillingFailure>> =>
        ok(
          await this.deps.payments.approvals(market, {
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
            limit: MAX_APPROVAL_ROWS,
          }),
        ),
      { readOnly: true },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Charging now

/** A new gateway charge with the account's default method, due now. */
function newGatewayCharge(
  deps: PaymentsDependencies,
  account: PaymentAccount,
  input: {
    readonly purpose: Charge['purpose'];
    readonly statementId: string | null;
    readonly amount: bigint;
    readonly requestedBy: string;
    readonly status: 'scheduled' | 'shadow';
    readonly at: Temporal.Instant;
  },
): Charge {
  const now = deps.clock.now();
  return {
    id: deps.ids.next<'Charge'>(),
    accountId: account.id,
    merchantId: account.merchantId,
    purpose: input.purpose,
    statementId: input.statementId,
    amount: input.amount,
    currency: account.currency,
    via: 'gateway',
    gateway: account.gateway,
    methodId: account.defaultMethodId,
    status: input.status,
    attempts: 0,
    nextAttemptAt: input.status === 'scheduled' ? input.at : null,
    chargeRef: null,
    failureCode: null,
    extraChargeRef: null,
    refunded: 0n,
    requestedBy: input.requestedBy,
    reference: null,
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    version: 1,
  };
}

export interface StatementRefInput {
  readonly statementId: string;
}

/**
 * Charges an issued statement now with the merchant's default method, whatever the automatic
 * schedule says (manual always wins). One try at once; a failure follows the Market's retries.
 * Refused while another charge of the statement is live or paid. Audited. Rule
 * `[billing.payment.charge]` (protected).
 */
export class ChargeStatementNow extends UseCase<StatementRefInput, Charge, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.charge-statement-now',
    rule: { kind: 'permissions', allOf: [PAYMENT_CHARGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: StatementRefInput) {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const { market } = context;
    const created = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<Charge, BillingFailure>> => {
        const statement = await this.deps.statements.findById(
          market,
          input.statementId as Id<'Statement'>,
        );
        if (statement === undefined) return err(STATEMENT_NOT_FOUND);
        if (statement.status !== 'issued') return err(NOT_ISSUED);
        if (statement.gross <= 0n) return err(NOTHING_DUE);
        const account = await this.deps.payments.accountOf(market, statement.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        if (account.defaultMethodId === null) return err(NO_METHOD);
        if (statement.currency !== account.currency) {
          return err(
            refused(
              'payments.currency-mismatch',
              'The statement is in another currency than the account',
            ),
          );
        }
        // A scheduled charge (every earlier try answered for good) is tried now, with its own
        // next key; one in flight is left to finish; a shadow one gives way to a real one.
        const existing = await this.deps.payments.statementCharges(market, [statement.id]);
        if (
          existing.some(
            (old) =>
              old.status === 'sending' || old.status === 'processing' || old.status === 'succeeded',
          )
        ) {
          return err(ALREADY_CHARGING);
        }
        const waiting = existing.find((old) => old.status === 'scheduled' && old.via === 'gateway');
        if (waiting !== undefined) {
          await this.deps.audit.record(
            context,
            chargeRequestedAudit.entry(waiting.id as Id, {
              after: {
                merchantId: waiting.merchantId as Id,
                purpose: 'statement',
                amount: money(waiting.amount, waiting.currency),
                statementId: statement.id as Id,
              },
            }),
          );
          return ok(waiting);
        }
        for (const old of existing) {
          if (old.status === 'shadow')
            await this.deps.payments.saveCharge(market, cancelled(old, this.deps.clock.now()));
        }
        const charge = newGatewayCharge(this.deps, account, {
          purpose: 'statement',
          statementId: statement.id,
          amount: statement.gross,
          requestedBy: admin,
          status: 'scheduled',
          at: this.deps.clock.now(),
        });
        if (!(await this.deps.payments.insertCharge(market, charge))) return err(ALREADY_CHARGING);
        await this.deps.audit.record(
          context,
          chargeRequestedAudit.entry(charge.id as Id, {
            after: {
              merchantId: charge.merchantId as Id,
              purpose: 'statement',
              amount: money(charge.amount, charge.currency),
              statementId: statement.id as Id,
            },
          }),
        );
        return ok(charge);
      },
    );
    if (!created.ok) return created;
    const tried = await tryCharge(this.deps, context, created.value.id);
    return tried.ok ? ok(tried.value.charge) : tried;
  }
}

export interface TopUpInput {
  readonly merchantId: string;
  /** Minor units of the account's currency. */
  readonly amount: bigint;
}

/**
 * Tops up a prepaid merchant's wallet with its default method, between the Market's smallest
 * and largest top-up. The wallet is credited when the gateway reports the money paid. Audited.
 * Rule `[billing.payment.charge]` (protected).
 */
export class TopUpWallet extends UseCase<TopUpInput, Charge, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.top-up-wallet',
    rule: { kind: 'permissions', allOf: [PAYMENT_CHARGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: TopUpInput) {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { topUp } = this.deps.settings.get(market.marketId).payments;
    if (
      input.amount < BigInt(topUp.min) ||
      input.amount > BigInt(topUp.max) ||
      input.amount <= 0n
    ) {
      return err(
        refused(
          'payments.top-up-out-of-range',
          `A top-up is ${topUp.min} to ${topUp.max} (minor units)`,
        ),
      );
    }
    const created = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<Charge, BillingFailure>> => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        if (account.terms !== 'prepaid') {
          return err(refused('payments.not-prepaid', 'Only a prepaid account has a wallet'));
        }
        if (account.defaultMethodId === null) return err(NO_METHOD);
        const charge = newGatewayCharge(this.deps, account, {
          purpose: 'top-up',
          statementId: null,
          amount: input.amount,
          requestedBy: admin,
          status: 'scheduled',
          at: this.deps.clock.now(),
        });
        // One top-up at a time (a unique index): a double submit never charges twice (Hassan M1).
        if (!(await this.deps.payments.insertCharge(market, charge))) {
          return err(
            refused('payments.top-up-pending', 'A top-up of this account is still on its way'),
          );
        }
        await this.deps.audit.record(
          context,
          chargeRequestedAudit.entry(charge.id as Id, {
            after: {
              merchantId: charge.merchantId as Id,
              purpose: 'top-up',
              amount: money(charge.amount, charge.currency),
              statementId: null,
            },
          }),
        );
        return ok(charge);
      },
    );
    if (!created.ok) return created;
    const tried = await tryCharge(this.deps, context, created.value.id);
    return tried.ok ? ok(tried.value.charge) : tried;
  }
}

// ---------------------------------------------------------------------------------------------
// Two-admin requests

const IN_FLIGHT = refused('payments.request-pending', 'A request of this kind is already waiting');

/** Refunds asked for and not ended, plus pending refund requests, of a charge. */
async function heldBack(
  deps: PaymentsDependencies,
  context: CallContext,
  chargeId: string,
): Promise<bigint> {
  const { market } = context;
  const refunds = await deps.payments.refundsOf(market, chargeId);
  const running = refunds
    .filter((refund) => refund.status === 'sending' || refund.status === 'pending')
    .reduce((sum, refund) => sum + refund.amount, 0n);
  const asked = (await deps.payments.pendingFor(market, chargeId, 'refund')).reduce(
    (sum, approval) => sum + BigInt(String(approval.payload.amount)),
    0n,
  );
  return running + asked;
}

function refundWindowOpen(
  charge: Charge,
  settings: MarketPaymentSettings,
  now: Temporal.Instant,
): boolean {
  return (
    charge.settledAt !== null &&
    now.epochMilliseconds <=
      charge.settledAt.epochMilliseconds + settings.payments.refundDays * 86_400_000
  );
}

export interface RefundRequestInput {
  readonly chargeId: string;
  readonly amount: bigint;
  readonly reason: string;
}

/**
 * Asks for a refund of a paid gateway charge, inside the Market's refund window and at most what
 * is left of it. A second admin approves it (then it is sent). Audited. Rule
 * `[billing.payment.approve]` (protected).
 */
export class RequestRefund extends UseCase<RefundRequestInput, PaymentApproval, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.request-refund',
    rule: { kind: 'permissions', allOf: [PAYMENT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RefundRequestInput) {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentApproval, BillingFailure>> => {
        const charge = await this.deps.payments.chargeById(market, input.chargeId);
        if (charge === undefined) return err(CHARGE_NOT_FOUND);
        const now = this.deps.clock.now();
        if (!refundWindowOpen(charge, settings, now)) {
          return err(
            refused(
              'payments.refund-window-closed',
              'The charge is not paid, or too old to refund',
            ),
          );
        }
        const left = refundable(charge, await heldBack(this.deps, context, charge.id));
        if (input.amount <= 0n || input.amount > left) {
          return err(
            refused('payments.refund-too-large', `At most ${left} (minor units) may be refunded`),
          );
        }
        const approval: PaymentApproval = {
          id: this.deps.ids.next<'PaymentApproval'>(),
          kind: 'refund',
          merchantId: charge.merchantId,
          targetId: charge.id,
          payload: { amount: minor(input.amount), currency: charge.currency },
          reason: input.reason,
          status: 'pending',
          requestedBy: admin,
          requestedAt: now,
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          version: 1,
        };
        await this.deps.payments.insertApproval(market, approval);
        await this.deps.audit.record(
          context,
          approvalRequestedAudit.entry(approval.id as Id, {
            after: {
              kind: 'refund',
              merchantId: charge.merchantId as Id,
              targetId: charge.id as Id,
              amount: money(input.amount, charge.currency),
            },
          }),
        );
        return ok(approval);
      },
    );
  }
}

export interface TermsRequestInput {
  readonly merchantId: string;
  readonly terms: PaymentTerms;
  readonly termsDays: number;
  readonly creditLimit: bigint;
  readonly autoCharge: boolean;
  readonly gateway: GatewayId;
  readonly reason: string;
}

/**
 * Asks to change a merchant's terms, credit limit, automatic charge or gateway. A second admin
 * approves it. Audited. Rule `[billing.payment.approve]` (protected).
 */
export class RequestTermsChange extends UseCase<
  TermsRequestInput,
  PaymentApproval,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.request-terms-change',
    rule: { kind: 'permissions', allOf: [PAYMENT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: TermsRequestInput) {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    if (!settings.payments.gateways.includes(input.gateway)) {
      return Promise.resolve(
        err(refused('payments.gateway-not-offered', 'The Market does not offer that gateway')),
      );
    }
    if (
      !PAYMENT_TERMS.includes(input.terms) ||
      input.termsDays < 0 ||
      input.termsDays > 90 ||
      input.creditLimit < 0n
    ) {
      return Promise.resolve(
        err(
          refused(
            'payments.bad-terms',
            'Terms are prepaid or postpaid, 0 to 90 days, a limit not below 0',
          ),
        ),
      );
    }
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentApproval, BillingFailure>> => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        if ((await this.deps.payments.pendingFor(market, account.id, 'account-terms')).length > 0) {
          return err(IN_FLIGHT);
        }
        const approval: PaymentApproval = {
          id: this.deps.ids.next<'PaymentApproval'>(),
          kind: 'account-terms',
          merchantId: account.merchantId,
          targetId: account.id,
          payload: {
            terms: input.terms,
            termsDays: input.termsDays,
            creditLimit: minor(input.creditLimit),
            autoCharge: input.autoCharge,
            gateway: input.gateway,
          },
          reason: input.reason,
          status: 'pending',
          requestedBy: admin,
          requestedAt: this.deps.clock.now(),
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          version: 1,
        };
        await this.deps.payments.insertApproval(market, approval);
        await this.deps.audit.record(
          context,
          approvalRequestedAudit.entry(approval.id as Id, {
            after: {
              kind: 'account-terms',
              merchantId: account.merchantId as Id,
              targetId: account.id as Id,
              amount: null,
            },
          }),
        );
        return ok(approval);
      },
    );
  }
}

export interface MarkPaidInput {
  readonly statementId: string;
  /** The bank transfer's reference or another note of how it was paid. */
  readonly reference: string;
  readonly reason: string;
}

async function unpaidStatement(
  deps: PaymentsDependencies,
  context: CallContext,
  statementId: string,
): Promise<
  Result<{ readonly statement: Statement; readonly charges: readonly Charge[] }, BillingFailure>
> {
  const { market } = context;
  const statement = await deps.statements.findById(market, statementId as Id<'Statement'>);
  if (statement === undefined) return err(STATEMENT_NOT_FOUND);
  if (statement.status !== 'issued') return err(NOT_ISSUED);
  if (statement.gross <= 0n) return err(NOTHING_DUE);
  const charges = await deps.payments.statementCharges(market, [statement.id]);
  if (charges.some((charge) => charge.status === 'succeeded')) {
    return err(refused('payments.already-paid', 'The statement is paid'));
  }
  if (charges.some((charge) => charge.status === 'sending' || charge.status === 'processing')) {
    return err(refused('payments.charge-in-flight', 'A charge of the statement is in progress'));
  }
  return ok({ statement, charges });
}

/**
 * Asks to record a statement as paid outside Drive (a bank transfer). A second admin approves
 * it; then a scheduled charge of the statement is cancelled. Audited. Rule
 * `[billing.payment.approve]` (protected).
 */
export class RequestMarkPaid extends UseCase<MarkPaidInput, PaymentApproval, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.request-mark-paid',
    rule: { kind: 'permissions', allOf: [PAYMENT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MarkPaidInput) {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentApproval, BillingFailure>> => {
        const found = await unpaidStatement(this.deps, context, input.statementId);
        if (!found.ok) return found;
        const { statement } = found.value;
        if ((await this.deps.payments.pendingFor(market, statement.id, 'mark-paid')).length > 0) {
          return err(IN_FLIGHT);
        }
        const approval: PaymentApproval = {
          id: this.deps.ids.next<'PaymentApproval'>(),
          kind: 'mark-paid',
          merchantId: statement.merchantId,
          targetId: statement.id,
          payload: {
            reference: input.reference,
            amount: minor(statement.gross),
            currency: statement.currency,
          },
          reason: input.reason,
          status: 'pending',
          requestedBy: admin,
          requestedAt: this.deps.clock.now(),
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          version: 1,
        };
        await this.deps.payments.insertApproval(market, approval);
        await this.deps.audit.record(
          context,
          approvalRequestedAudit.entry(approval.id as Id, {
            after: {
              kind: 'mark-paid',
              merchantId: statement.merchantId as Id,
              targetId: statement.id as Id,
              amount: money(statement.gross, statement.currency),
            },
          }),
        );
        return ok(approval);
      },
    );
  }
}

export interface DecideApprovalInput {
  readonly approvalId: string;
  readonly decision: 'approved' | 'rejected';
  readonly note: string | null;
}

/** What deciding did: the request as decided, and a refund it sent. */
export interface DecidedApproval {
  readonly approval: PaymentApproval;
  readonly refund?: Refund;
}

/**
 * A second admin approves or rejects a request. Approving runs it: new terms are applied and
 * the credit reviewed; a statement paid outside Drive gets its offline charge; a refund is
 * checked again and sent to the gateway (after the unit). The asker cannot decide their own
 * request (also a CHECK in the database). Audited. Rule `[billing.payment.approve]` (protected).
 */
export class DecidePaymentApproval extends UseCase<
  DecideApprovalInput,
  DecidedApproval,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.decide-payment-approval',
    rule: { kind: 'permissions', allOf: [PAYMENT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DecideApprovalInput) {
    const admin = adminOf(context);
    if (admin === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const recorded = await refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<
          Result<{ approval: PaymentApproval; refund?: Refund; charge?: Charge }, BillingFailure>
        > => {
          const stored = await this.deps.payments.approvalById(market, input.approvalId);
          if (stored === undefined) return err(APPROVAL_NOT_FOUND);
          const now = this.deps.clock.now();
          const approval = decided(stored, input.decision, admin, input.note, now);
          await this.deps.payments.saveApproval(market, approval);
          await this.deps.audit.record(
            context,
            approvalDecidedAudit.entry(approval.id as Id, {
              after: {
                kind: approval.kind,
                decision: input.decision,
                targetId: approval.targetId as Id,
              },
            }),
          );
          if (input.decision === 'rejected') return ok({ approval });
          switch (approval.kind) {
            case 'account-terms':
              return this.applyTerms(context, approval, settings, now);
            case 'mark-paid':
              return this.applyMarkPaid(context, approval, settings, now);
            case 'refund':
              return this.startRefund(context, approval, settings, now, admin);
          }
        },
      ),
    );
    if (!recorded.ok) return recorded;
    const { approval, refund, charge } = recorded.value;
    if (refund === undefined || charge === undefined) return ok({ approval });
    const sent = await sendRefund(this.deps, context, refund, charge);
    return ok({ approval, refund: sent });
  }

  private async applyTerms(
    context: CallContext,
    approval: PaymentApproval,
    settings: MarketPaymentSettings,
    now: Temporal.Instant,
  ): Promise<Result<{ approval: PaymentApproval }, BillingFailure>> {
    const { market } = context;
    const account = await this.deps.payments.accountById(market, approval.targetId);
    if (account === undefined) return err(ACCOUNT_NOT_FOUND);
    const payload = approval.payload;
    const gateway = String(payload.gateway) as GatewayId;
    if (!GATEWAY_IDS.includes(gateway))
      return err(refused('payments.bad-terms', 'Unknown gateway'));
    const next = withTerms(
      account,
      {
        terms: String(payload.terms) as PaymentTerms,
        termsDays: Number(payload.termsDays),
        creditLimit: BigInt(String(payload.creditLimit)),
        autoCharge: payload.autoCharge === true,
        gateway,
      },
      now,
    );
    await this.deps.payments.saveAccount(market, next);
    await reviewAccount(this.deps, context, next, settings, now);
    return ok({ approval });
  }

  private async applyMarkPaid(
    context: CallContext,
    approval: PaymentApproval,
    settings: MarketPaymentSettings,
    now: Temporal.Instant,
  ): Promise<Result<{ approval: PaymentApproval }, BillingFailure>> {
    const { market } = context;
    const found = await unpaidStatement(this.deps, context, approval.targetId);
    if (!found.ok) return found;
    const { statement, charges } = found.value;
    const account = await this.deps.payments.accountOf(market, statement.merchantId);
    if (account === undefined) return err(ACCOUNT_NOT_FOUND);
    for (const old of charges) {
      if (old.status === 'scheduled' || old.status === 'shadow') {
        await this.deps.payments.saveCharge(market, cancelled(old, now));
      }
    }
    const charge: Charge = {
      id: this.deps.ids.next<'Charge'>(),
      accountId: account.id,
      merchantId: account.merchantId,
      purpose: 'statement',
      statementId: statement.id,
      amount: statement.gross,
      currency: statement.currency,
      via: 'offline',
      gateway: null,
      methodId: null,
      status: 'succeeded',
      attempts: 0,
      nextAttemptAt: null,
      chargeRef: null,
      failureCode: null,
      extraChargeRef: null,
      refunded: 0n,
      requestedBy: approval.requestedBy,
      reference: String(approval.payload.reference).slice(0, 120),
      createdAt: now,
      updatedAt: now,
      settledAt: now,
      version: 1,
    };
    if (!(await this.deps.payments.insertCharge(market, charge))) return err(ALREADY_CHARGING);
    await afterSettled(this.deps, context, charge, settings, now);
    return ok({ approval });
  }

  private async startRefund(
    context: CallContext,
    approval: PaymentApproval,
    settings: MarketPaymentSettings,
    now: Temporal.Instant,
    admin: string,
  ): Promise<
    Result<{ approval: PaymentApproval; refund: Refund; charge: Charge }, BillingFailure>
  > {
    const { market } = context;
    const charge = await this.deps.payments.chargeById(market, approval.targetId);
    if (charge === undefined) return err(CHARGE_NOT_FOUND);
    const amount = BigInt(String(approval.payload.amount));
    // Checked again: other refunds may have run since it was asked (this request no longer pends).
    const running = (await this.deps.payments.refundsOf(market, charge.id))
      .filter((refund) => refund.status === 'sending' || refund.status === 'pending')
      .reduce((sum, refund) => sum + refund.amount, 0n);
    if (!refundWindowOpen(charge, settings, now) || amount > refundable(charge, running)) {
      return err(refused('payments.refund-too-large', 'The charge no longer allows this refund'));
    }
    const refund: Refund = {
      id: this.deps.ids.next<'Refund'>(),
      chargeId: charge.id,
      merchantId: charge.merchantId,
      amount,
      currency: charge.currency,
      status: 'sending',
      refundRef: null,
      failureCode: null,
      reason: approval.reason,
      requestedBy: approval.requestedBy,
      approvedBy: admin,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.payments.insertRefund(market, refund);
    return ok({ approval, refund, charge });
  }
}

/** Sends an approved refund and records the gateway's answer (a transient refusal stays `sending`). */
async function sendRefund(
  deps: PaymentsDependencies,
  context: CallContext,
  refund: Refund,
  charge: Charge,
): Promise<Refund> {
  const { market } = context;
  if (charge.gateway === null || charge.chargeRef === null) return refund;
  const answer = await deps.gateways.get(charge.gateway).refund({
    chargeRef: charge.chargeRef,
    amount: money(refund.amount, refund.currency),
    idempotencyKey: `refund:${refund.id}`,
    metadata: { marketId: market.marketId, refundId: refund.id, chargeId: charge.id },
  });
  return unitValue(deps.unitOfWork, market, async () => {
    const current = (await deps.payments.refundsOf(market, charge.id)).find(
      (row) => row.id === refund.id,
    );
    if (current === undefined || current.status !== 'sending') return current ?? refund;
    const now = deps.clock.now();
    if (!answer.ok) {
      if (answer.error.transient) return current;
      const failed: Refund = {
        ...current,
        status: 'failed',
        failureCode: answer.error.code,
        updatedAt: now,
        version: current.version + 1,
      };
      await deps.payments.saveRefund(market, failed);
      return failed;
    }
    const next: Refund = {
      ...current,
      status: answer.value.status,
      refundRef: answer.value.refundRef,
      updatedAt: now,
      version: current.version + 1,
    };
    await deps.payments.saveRefund(market, next);
    if (next.status === 'succeeded') await refundSucceeded(deps, context, next, now);
    return next;
  });
}

/** A refund reached the merchant: the charge counts it, a top-up's wallet gives it back. */
async function refundSucceeded(
  deps: PaymentsDependencies,
  context: CallContext,
  refund: Refund,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const charge = await deps.payments.chargeById(market, refund.chargeId);
  if (charge === undefined) return;
  const refunded =
    charge.refunded + refund.amount > charge.amount
      ? charge.amount
      : charge.refunded + refund.amount;
  await deps.payments.saveCharge(market, {
    ...charge,
    refunded,
    updatedAt: now,
    version: charge.version + 1,
  });
  if (charge.purpose === 'top-up') {
    await deps.payments.addWalletEntry(market, {
      id: deps.ids.next<'WalletEntry'>(),
      accountId: charge.accountId,
      merchantId: charge.merchantId,
      kind: 'refund',
      amount: -refund.amount,
      currency: refund.currency,
      sourceId: refund.id,
      occurredAt: now,
    });
  }
}

/** The asker takes back a request still pending. Audited. Rule `[billing.payment.approve]`. */
export class WithdrawPaymentApproval extends UseCase<
  { readonly approvalId: string },
  PaymentApproval,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.withdraw-payment-approval',
    rule: { kind: 'permissions', allOf: [PAYMENT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly approvalId: string }) {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<PaymentApproval, BillingFailure>> => {
          const stored = await this.deps.payments.approvalById(market, input.approvalId);
          if (stored === undefined) return err(APPROVAL_NOT_FOUND);
          const approval = withdrawn(stored, admin, this.deps.clock.now());
          await this.deps.payments.saveApproval(market, approval);
          await this.deps.audit.record(
            context,
            approvalDecidedAudit.entry(approval.id as Id, {
              after: {
                kind: approval.kind,
                decision: 'withdrawn',
                targetId: approval.targetId as Id,
              },
            }),
          );
          return ok(approval);
        },
      ),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Automatic: issued statements, due charges, credit review

export interface StatementIssuedInput {
  readonly event: EventDelivery;
  readonly statementId: string;
}

/**
 * When a statement is issued (`billing.statement-issued.v1`), once: a prepaid merchant pays it
 * from the wallet at once (and an automatic top-up is scheduled when the balance fell below the
 * Market's mark); a postpaid merchant with automatic charge and a saved method gets a charge on
 * the Market's schedule (`shadow`: recorded, never sent). Then the credit is reviewed. A
 * merchant without a payment account is left to manual settlement. Rule `system`.
 */
export class SettleIssuedStatement extends UseCase<
  StatementIssuedInput,
  { readonly charged: boolean },
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.settle-issued-statement',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: StatementIssuedInput) {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const once = await this.deps.unitOfWork.runOnce(
      market,
      input.event,
      async (): Promise<Result<{ readonly charged: boolean }, BillingFailure>> => {
        const statement = await this.deps.statements.findById(
          market,
          input.statementId as Id<'Statement'>,
        );
        if (statement === undefined || statement.status !== 'issued' || statement.gross <= 0n) {
          return ok({ charged: false });
        }
        const account = await this.deps.payments.accountOf(market, statement.merchantId);
        if (account === undefined || account.currency !== statement.currency)
          return ok({ charged: false });
        const now = this.deps.clock.now();
        if (account.terms === 'prepaid') {
          await this.fromWallet(context, account, statement, settings, now);
          return ok({ charged: true });
        }
        const mode = settings.payments.autoCharge;
        let charged = false;
        if (mode !== 'off' && account.autoCharge && account.defaultMethodId !== null) {
          const at = (statement.issuedAt ?? now).add({
            hours: settings.payments.chargeDelayDays * 24,
          });
          charged = await this.deps.payments.insertCharge(
            market,
            newGatewayCharge(this.deps, account, {
              purpose: 'statement',
              statementId: statement.id,
              amount: statement.gross,
              requestedBy: 'system',
              status: mode === 'on' ? 'scheduled' : 'shadow',
              at,
            }),
          );
        }
        await reviewAccount(this.deps, context, account, settings, now);
        return ok({ charged });
      },
    );
    if (!once.ok) return once;
    return ok(once.value.handled ? once.value.value : { charged: false });
  }

  private async fromWallet(
    context: CallContext,
    account: PaymentAccount,
    statement: Statement,
    settings: MarketPaymentSettings,
    now: Temporal.Instant,
  ): Promise<void> {
    const { market } = context;
    const charge: Charge = {
      ...newGatewayCharge(this.deps, account, {
        purpose: 'statement',
        statementId: statement.id,
        amount: statement.gross,
        requestedBy: 'system',
        status: 'scheduled',
        at: now,
      }),
      via: 'wallet',
      gateway: null,
      methodId: null,
      status: 'succeeded',
      nextAttemptAt: null,
      settledAt: now,
    };
    if (!(await this.deps.payments.insertCharge(market, charge))) return;
    await this.deps.payments.addWalletEntry(market, {
      id: this.deps.ids.next<'WalletEntry'>(),
      accountId: account.id,
      merchantId: account.merchantId,
      kind: 'statement',
      amount: -statement.gross,
      currency: statement.currency,
      sourceId: statement.id,
      occurredAt: now,
    });
    await afterSettled(this.deps, context, charge, settings, now);
    await scheduleAutoTopUp(this.deps, context, account, settings, now);
  }
}

/**
 * An automatic top-up when a prepaid wallet is below the Market's mark, there is a default
 * method, and no top-up is already on its way (`shadow` under automatic charge in shadow).
 */
async function scheduleAutoTopUp(
  deps: PaymentsDependencies,
  context: CallContext,
  account: PaymentAccount,
  settings: MarketPaymentSettings,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const { autoTopUp, autoCharge } = settings.payments;
  if (autoTopUp.amount <= 0 || autoCharge === 'off' || account.defaultMethodId === null) return;
  if ((await deps.payments.walletBalance(market, account.id)) >= BigInt(autoTopUp.below)) return;
  const recent = await deps.payments.charges(market, { merchantId: account.merchantId, limit: 20 });
  if (
    recent.some(
      (charge) => charge.purpose === 'top-up' && OPEN_CHARGE_STATUSES.includes(charge.status),
    )
  )
    return;
  await deps.payments.insertCharge(
    market,
    newGatewayCharge(deps, account, {
      purpose: 'top-up',
      statementId: null,
      amount: BigInt(autoTopUp.amount),
      requestedBy: 'system',
      status: autoCharge === 'on' ? 'scheduled' : 'shadow',
      at: now,
    }),
  );
}

export interface DueChargesResult {
  readonly tried: number;
  readonly checked: number;
}

/**
 * The charges job (every 5 minutes per Market): tries the gateway charges that are due (and
 * takes again a try left `sending` by a dead process, with the same key), then asks the gateway
 * about charges `processing` for hours (a lost webhook). Rule `system`.
 */
export class RunDueCharges extends UseCase<
  Record<string, never>,
  DueChargesResult,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.run-due-charges',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const now = this.deps.clock.now();
    const due = await unitValue(
      this.deps.unitOfWork,
      market,
      () =>
        this.deps.payments.dueCharges(
          market,
          now,
          now.subtract({ minutes: STUCK_MINUTES }),
          DUE_BATCH,
        ),
      { readOnly: true },
    );
    let tried = 0;
    for (const charge of due) {
      const result = await tryCharge(this.deps, context, charge.id);
      if (result.ok && result.value.tried) tried += 1;
    }
    const processing = await unitValue(
      this.deps.unitOfWork,
      market,
      () =>
        this.deps.payments.processingCharges(
          market,
          now.subtract({ hours: PROCESSING_CHECK_HOURS }),
          DUE_BATCH,
        ),
      { readOnly: true },
    );
    let checked = 0;
    for (const charge of processing) {
      if (charge.gateway === null || charge.chargeRef === null) continue;
      const status = await this.deps.gateways.get(charge.gateway).chargeStatus(charge.chargeRef);
      if (!status.ok || status.value.status === 'processing') continue;
      const report = status.value;
      checked += 1;
      await unitValue(this.deps.unitOfWork, market, async () => {
        const current = await this.deps.payments.chargeById(market, charge.id);
        if (current === undefined) return;
        const next = afterReport(
          current,
          {
            status: report.status === 'succeeded' ? 'succeeded' : 'failed',
            chargeRef: report.chargeRef ?? charge.chargeRef ?? '',
            ...(report.failureCode === undefined ? {} : { failureCode: report.failureCode }),
          },
          settings.payments.retryDays,
          this.deps.clock.now(),
        );
        if (next === undefined) return;
        await this.deps.payments.saveCharge(market, next);
        await afterSettled(this.deps, context, next, settings, this.deps.clock.now());
      });
    }
    return ok({ tried, checked });
  }
}

/**
 * The credit review job (every 15 minutes per Market): reviews the accounts reviewed longest ago,
 * so an overdue statement holds bookings without anything else happening. Rule `system`.
 */
export class ReviewCreditHolds extends UseCase<
  Record<string, never>,
  { readonly reviewed: number },
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.review-credit-holds',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const accounts = await unitValue(
      this.deps.unitOfWork,
      market,
      () => this.deps.payments.accountsToReview(market, REVIEW_BATCH),
      { readOnly: true },
    );
    for (const stale of accounts) {
      await unitValue(this.deps.unitOfWork, market, async () => {
        const account = await this.deps.payments.accountById(market, stale.id);
        if (account !== undefined)
          await reviewAccount(this.deps, context, account, settings, this.deps.clock.now());
      });
    }
    return ok({ reviewed: accounts.length });
  }
}

/** Drops handled webhook events older than 90 days (once a day). Rule `system`. */
export class PurgeProviderEvents extends UseCase<
  Record<string, never>,
  { readonly purged: number },
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.purge-provider-events',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const before = this.deps.clock.now().subtract({ hours: PROVIDER_EVENT_DAYS * 24 });
    const purged = await unitValue(this.deps.unitOfWork, market, () =>
      this.deps.payments.purgeProviderEvents(market, before),
    );
    return ok({ purged });
  }
}

// ---------------------------------------------------------------------------------------------
// Gateway webhooks

export interface PaymentWebhookInput {
  readonly gateway: GatewayId;
  readonly rawBody: Buffer;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

export type PaymentWebhookOutcome = 'applied' | 'ignored' | 'duplicate';

/**
 * A gateway's webhook for this Market: the signature over the raw body is the authentication
 * (a gateway without credentials refuses every body). The event id is recorded once; then a
 * charge's outcome is applied (a processing bank debit, a lost answer), a refund's end recorded,
 * a customer's saved methods read again, or a one-off payment (a tip) published. An event about
 * nothing of this Market is recorded and ignored. Rule `anonymous`.
 */
export class HandlePaymentWebhook extends UseCase<
  PaymentWebhookInput,
  PaymentWebhookOutcome,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.handle-payment-webhook',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: PaymentWebhookInput) {
    const { market } = context;
    const gateway = this.deps.gateways.get(input.gateway);
    const verified = gateway.enabled
      ? gateway.verifyWebhook(input.rawBody, input.headers, this.deps.clock.now())
      : err('signature-invalid' as const);
    if (!verified.ok)
      return err(refused(`payments.webhook-${verified.error}`, 'The webhook was refused'));
    const event = verified.value;
    const settings = this.deps.settings.get(market.marketId);

    // A customer's methods changed: read the list before the unit (never a call inside one).
    let listed: { account: PaymentAccount; methods: readonly SavedMethod[] } | undefined;
    if (event.kind === 'methods-changed') {
      const account = await unitValue(
        this.deps.unitOfWork,
        market,
        () => this.deps.payments.accountByCustomer(market, input.gateway, event.customerRef),
        { readOnly: true },
      );
      if (account !== undefined) {
        const methods = await gateway.listMethods(event.customerRef);
        // Retried by the gateway: nothing is recorded until the list could be read.
        if (!methods.ok)
          return err(refused('payments.webhook-retry-later', 'The methods could not be read'));
        listed = { account, methods: methods.value };
      }
    }

    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentWebhookOutcome, BillingFailure>> => {
        const now = this.deps.clock.now();
        const fresh = await this.deps.payments.recordProviderEvent(market, {
          gateway: input.gateway,
          eventId: event.id,
          type: event.type,
          at: now,
        });
        if (!fresh) return ok('duplicate');
        return ok(await this.apply(context, input.gateway, event, settings, now, listed));
      },
    );
  }

  private async apply(
    context: CallContext,
    gateway: GatewayId,
    event: PaymentEvent,
    settings: MarketPaymentSettings,
    now: Temporal.Instant,
    listed: { account: PaymentAccount; methods: readonly SavedMethod[] } | undefined,
  ): Promise<PaymentWebhookOutcome> {
    const { market } = context;
    switch (event.kind) {
      case 'charge-succeeded':
      case 'charge-failed': {
        const byId =
          event.chargeId === undefined
            ? undefined
            : await this.deps.payments.chargeById(market, event.chargeId);
        const charge = byId ?? (await this.deps.payments.chargeByRef(market, event.chargeRef));
        if (charge === undefined || charge.gateway !== gateway) return 'ignored';
        const report = {
          chargeRef: event.chargeRef,
          ...(event.attempt === undefined ? {} : { attempt: event.attempt }),
        };
        let next: Charge | undefined;
        if (reportsCurrentTry(charge, report)) {
          next = afterReport(
            charge,
            {
              status: event.kind === 'charge-succeeded' ? 'succeeded' : 'failed',
              chargeRef: event.chargeRef,
              ...(event.kind === 'charge-failed' && event.failureCode !== undefined
                ? { failureCode: event.failureCode }
                : {}),
            },
            settings.payments.retryDays,
            now,
          );
        } else if (event.kind === 'charge-succeeded') {
          // An earlier try was paid after all: never dropped (Hassan H1, H2).
          const others =
            charge.statementId === null
              ? []
              : (await this.deps.payments.statementCharges(market, [charge.statementId])).filter(
                  (other) =>
                    other.id !== charge.id &&
                    (other.status === 'succeeded' || OPEN_CHARGE_STATUSES.includes(other.status)),
                );
          next = paidByEarlierTry(charge, event.chargeRef, others.length > 0, now);
        }
        // A failure of an earlier try says nothing of the current one.
        if (next === undefined) return 'ignored';
        await this.deps.payments.saveCharge(market, next);
        // A flag on a charge that keeps its state (paid twice, paid after its end) settles nothing
        // again: it is published for the admins, who refund the extra payment at the provider.
        if (next.status !== charge.status)
          await afterSettled(this.deps, context, next, settings, now);
        if (next.extraChargeRef !== null && next.extraChargeRef !== charge.extraChargeRef) {
          await this.deps.outbox.append(context, [overpaymentDetectedEvent(next, now)]);
        }
        return 'applied';
      }
      case 'refund-settled': {
        const refund = await this.deps.payments.refundByRef(market, event.refundRef);
        if (refund === undefined || refund.status === 'succeeded' || refund.status === 'failed')
          return 'ignored';
        const next: Refund = {
          ...refund,
          status: event.status,
          updatedAt: now,
          version: refund.version + 1,
        };
        await this.deps.payments.saveRefund(market, next);
        if (next.status === 'succeeded') await refundSucceeded(this.deps, context, next, now);
        return 'applied';
      }
      case 'methods-changed': {
        if (listed === undefined) return 'ignored';
        const current = await this.deps.payments.accountById(market, listed.account.id);
        if (current === undefined) return 'ignored';
        await syncMethods(
          this.deps,
          market,
          current,
          listed.methods,
          allowedKinds(this.deps, settings, current.gateway),
        );
        return 'applied';
      }
      case 'payment-completed': {
        const paymentId = event.metadata.paymentId;
        if (event.metadata.purpose !== 'tip' || paymentId === undefined || !UUID.test(paymentId))
          return 'ignored';
        if (event.metadata.marketId !== market.marketId) return 'ignored';
        await this.deps.outbox.append(context, [
          oneOffPaymentEvent({ paymentId, purpose: 'tip', gateway }, now),
        ]);
        return 'applied';
      }
      case 'ignored':
        return 'ignored';
    }
  }
}

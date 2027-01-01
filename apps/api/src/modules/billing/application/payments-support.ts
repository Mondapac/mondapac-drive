import {
  err,
  money,
  ok,
  type CallContext,
  type MarketContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../platform/unit-of-work/unit-of-work';
import type {
  GatewayId,
  MethodKind,
  SavedMethod,
} from '../../../platform/payments/payment-gateway';
import { afterTry, attemptKey, sending, type Charge } from '../domain/charge';
import { chargeSettledEvent, creditHoldChangedEvent } from '../domain/payment-events';
import {
  holdReasonOf,
  reviewed,
  type CreditPosition,
  type PaymentAccount,
  type PaymentMethod,
} from '../domain/payment-account';
import type { BillingFailure } from './failure';
import type { MarketPaymentSettings, PaymentsDependencies } from './payments-ports';

// What the payment use cases share (package 105): the credit review, one try of a charge, the
// gateway customer and the saved methods. None of it opens a gateway call inside a unit of work:
// a unit claims or records, the gateway is called between two units.

export const ACCOUNT_NOT_FOUND: BillingFailure = Object.freeze({
  code: 'payments.account-not-found',
  message: 'The merchant has no payment account',
});
export const CHARGE_NOT_FOUND: BillingFailure = Object.freeze({
  code: 'payments.charge-not-found',
  message: 'No such charge',
});
export const APPROVAL_NOT_FOUND: BillingFailure = Object.freeze({
  code: 'payments.approval-not-found',
  message: 'No such request',
});

/**
 * Runs `work` in one unit and answers its plain value: for units that cannot fail with a
 * billing failure (a read, or a write with nothing to refuse).
 */
export async function unitValue<T>(
  unitOfWork: UnitOfWork,
  market: MarketContext,
  work: () => Promise<T>,
  options?: UnitOfWorkOptions,
): Promise<T> {
  const result = await unitOfWork.run(market, async () => ok(await work()), options);
  if (!result.ok) throw new Error('A value unit answered err');
  return result.value;
}

/** A gateway refusal as a billing failure; the provider's message never reaches the answer. */
export function gatewayFailure(code: string): BillingFailure {
  return { code: 'payments.gateway-refused', message: `The payment gateway refused (${code})` };
}

/** The most statements a review reads per merchant. */
const REVIEW_STATEMENTS = 200;

/** Fills `{merchantId}` in a return address. */
export function addressFor(template: string, merchantId: string): string {
  return template.replaceAll('{merchantId}', encodeURIComponent(merchantId));
}

/**
 * What the rules see of the merchant now: the wallet, the fees not yet on a statement, and
 * the issued statements not paid with their due instant (issue + terms days). Inside a unit.
 */
export async function creditPositionOf(
  deps: PaymentsDependencies,
  market: MarketContext,
  account: PaymentAccount,
  now: Temporal.Instant,
): Promise<CreditPosition> {
  const walletBalance = await deps.payments.walletBalance(market, account.id);
  const totals = await deps.lines.totals(market, {
    kind: 'open',
    merchantId: account.merchantId,
    before: now,
    currency: account.currency,
  });
  const openFees = totals.reduce((sum, total) => sum + total.gross, 0n);
  if (account.terms === 'prepaid') {
    return { walletBalance, openFees, unpaid: 0n, oldestDue: null, failedCharge: false };
  }
  const issued = await deps.statements.list(market, {
    merchantId: account.merchantId,
    status: 'issued',
    limit: REVIEW_STATEMENTS,
  });
  const charges = await deps.payments.statementCharges(
    market,
    issued.map((statement) => statement.id),
  );
  let unpaid = 0n;
  let oldestDue: Temporal.Instant | null = null;
  let failedCharge = false;
  for (const statement of issued) {
    if (statement.gross <= 0n || statement.issuedAt === null) continue;
    const mine = charges.filter((charge) => charge.statementId === statement.id);
    if (mine.some((charge) => charge.status === 'succeeded')) continue;
    unpaid += statement.gross;
    const due = statement.issuedAt.add({ hours: account.termsDays * 24 });
    if (oldestDue === null || due.epochMilliseconds < oldestDue.epochMilliseconds) oldestDue = due;
    // Only the newest charge of the statement counts: a failed one followed by a new try is not.
    if (mine[0]?.status === 'failed') failedCharge = true;
  }
  return { walletBalance, openFees, unpaid, oldestDue, failedCharge };
}

/**
 * Reviews one account inside the caller's unit: the rules' reason now, and whether bookings
 * stop. Saves and publishes `billing.credit-hold-changed.v1` when `held` changed. Answers the
 * account as saved.
 */
export async function reviewAccount(
  deps: PaymentsDependencies,
  context: CallContext,
  account: PaymentAccount,
  settings: MarketPaymentSettings,
  now: Temporal.Instant,
  manual?: { readonly hold: PaymentAccount['manualHold']; readonly reason: string | null },
): Promise<PaymentAccount> {
  const { market } = context;
  const position = await creditPositionOf(deps, market, account, now);
  const rule =
    settings.payments.creditHold === 'off'
      ? null
      : holdReasonOf(account, position, settings.payments.overdueGraceDays, now);
  const next = reviewed(
    account,
    {
      rule,
      ...(manual === undefined ? {} : { manual: manual.hold, manualReason: manual.reason }),
    },
    settings.payments.creditHold,
    now,
  );
  await deps.payments.saveAccount(market, next);
  if (next.held !== account.held) {
    await deps.outbox.append(context, [creditHoldChangedEvent(next, now)]);
  }
  return next;
}

/** The gateway's customer for the account, created once (the key is the account's id). */
export async function ensureCustomer(
  deps: PaymentsDependencies,
  market: MarketContext,
  account: PaymentAccount,
): Promise<Result<PaymentAccount, BillingFailure>> {
  if (account.customerRef !== null) return ok(account);
  const gateway = deps.gateways.get(account.gateway);
  const created = await gateway.createCustomer({
    idempotencyKey: `customer:${account.id}:${account.gateway}`,
    metadata: { merchantId: account.merchantId, accountId: account.id, marketId: market.marketId },
  });
  if (!created.ok) return err(gatewayFailure(created.error.code));
  return deps.unitOfWork.run(market, async () => {
    const stored = await deps.payments.accountById(market, account.id);
    if (stored === undefined) return err(ACCOUNT_NOT_FOUND);
    if (stored.customerRef !== null) return ok(stored);
    const next: PaymentAccount = {
      ...stored,
      customerRef: created.value.customerRef,
      updatedAt: deps.clock.now(),
      version: stored.version + 1,
    };
    await deps.payments.saveAccount(market, next);
    return ok(next);
  });
}

/**
 * Brings the stored methods in line with the gateway's list inside a unit: new ones are kept,
 * gone ones removed; the default moves to the oldest method when it went, or is set when there
 * was none. Answers the account and its live methods.
 */
export async function syncMethods(
  deps: PaymentsDependencies,
  market: MarketContext,
  account: PaymentAccount,
  listed: readonly SavedMethod[],
  allowed: readonly MethodKind[],
): Promise<{ readonly account: PaymentAccount; readonly methods: readonly PaymentMethod[] }> {
  const now = deps.clock.now();
  const stored = await deps.payments.methodsOf(market, account.id);
  const kept: PaymentMethod[] = [];
  for (const method of listed.filter((item) => allowed.includes(item.kind))) {
    kept.push(
      await deps.payments.keepMethod(market, {
        id: stored.find((row) => row.ref === method.ref)?.id ?? deps.ids.next<'PaymentMethod'>(),
        accountId: account.id,
        ref: method.ref,
        kind: method.kind,
        brand: method.brand,
        last4: method.last4,
        expMonth: method.expMonth,
        expYear: method.expYear,
        createdAt: now,
        removedAt: null,
      }),
    );
  }
  for (const gone of stored.filter((row) => !kept.some((method) => method.id === row.id))) {
    await deps.payments.removeMethod(market, gone.id, now);
  }
  let next = account;
  const defaultLive = kept.some((method) => method.id === account.defaultMethodId);
  if (!defaultLive) {
    next = {
      ...account,
      defaultMethodId: kept[0]?.id ?? null,
      updatedAt: now,
      version: account.version + 1,
    };
    await deps.payments.saveAccount(market, next);
  }
  return { account: next, methods: kept };
}

/** The method kinds a Market allows that the account's gateway can take. */
export function allowedKinds(
  deps: PaymentsDependencies,
  settings: MarketPaymentSettings,
  gateway: GatewayId,
): MethodKind[] {
  const offered = deps.gateways.get(gateway).methodKinds;
  return settings.payments.methods.filter((kind) => offered.includes(kind));
}

/** What a try did, for the caller's answer. */
export interface TryResult {
  readonly charge: Charge;
  /** False when the charge was not this try's to make (moved on meanwhile). */
  readonly tried: boolean;
}

/**
 * One try of a gateway charge: claims it (`sending`) in a unit, calls the gateway with the
 * try's idempotency key outside any unit, and records the answer in a second unit (a success
 * of a top-up credits the wallet; a final outcome publishes `billing.charge-settled.v1` and
 * reviews the merchant's credit). A claim lost to another worker does nothing.
 */
export async function tryCharge(
  deps: PaymentsDependencies,
  context: CallContext,
  chargeId: string,
): Promise<Result<TryResult, BillingFailure>> {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  const claimed = await deps.unitOfWork.run(market, async () => {
    const charge = await deps.payments.chargeById(market, chargeId);
    if (charge === undefined) return err(CHARGE_NOT_FOUND);
    if (
      charge.via !== 'gateway' ||
      (charge.status !== 'scheduled' && charge.status !== 'sending')
    ) {
      return ok({ charge, account: undefined, method: undefined });
    }
    const account = await deps.payments.accountById(market, charge.accountId);
    const methods = account === undefined ? [] : await deps.payments.methodsOf(market, account.id);
    const method = methods.find((row) => row.id === charge.methodId);
    const claim = sending(charge, deps.clock.now());
    await deps.payments.saveCharge(market, claim);
    return ok({ charge: claim, account, method });
  });
  if (!claimed.ok) return claimed;
  const { charge, account, method } = claimed.value;
  if (account === undefined) return ok({ charge, tried: false });

  const gateway = deps.gateways.get(charge.gateway ?? account.gateway);
  const answer =
    method === undefined || account.customerRef === null
      ? err({ code: 'payments.no-method', transient: false })
      : await gateway.charge({
          customerRef: account.customerRef,
          methodRef: method.ref,
          methodKind: method.kind,
          amount: money(charge.amount, charge.currency),
          idempotencyKey: attemptKey(charge),
          chargeId: charge.id,
          attempt: charge.attempts + 1,
          description:
            charge.purpose === 'statement'
              ? 'Mondapac Drive delivery statement'
              : 'Mondapac Drive wallet top-up',
          metadata: {
            marketId: market.marketId,
            merchantId: charge.merchantId,
            purpose: charge.purpose,
            ...(charge.statementId === null ? {} : { statementId: charge.statementId }),
          },
        });

  return deps.unitOfWork.run(market, async () => {
    const now = deps.clock.now();
    const current = await deps.payments.chargeById(market, charge.id);
    // A webhook may have settled it meanwhile: its answer stands.
    if (current === undefined || current.version !== charge.version) {
      return ok({ charge: current ?? charge, tried: true });
    }
    const next = afterTry(current, answer, settings.payments.retryDays, now);
    await deps.payments.saveCharge(market, next);
    await afterSettled(deps, context, next, settings, now);
    return ok({ charge: next, tried: true });
  });
}

/**
 * What follows a charge that reached an end, inside the unit that recorded it: a paid top-up
 * credits the wallet, a final outcome is published, and the merchant's credit is reviewed.
 */
export async function afterSettled(
  deps: PaymentsDependencies,
  context: CallContext,
  charge: Charge,
  settings: MarketPaymentSettings,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  if (charge.status !== 'succeeded' && charge.status !== 'failed') return;
  if (charge.status === 'succeeded' && charge.purpose === 'top-up') {
    await deps.payments.addWalletEntry(market, {
      id: deps.ids.next<'WalletEntry'>(),
      accountId: charge.accountId,
      merchantId: charge.merchantId,
      kind: 'top-up',
      amount: charge.amount,
      currency: charge.currency,
      sourceId: charge.id,
      occurredAt: now,
    });
  }
  await deps.outbox.append(context, [chargeSettledEvent(charge, now)]);
  const account = await deps.payments.accountById(market, charge.accountId);
  if (account !== undefined) await reviewAccount(deps, context, account, settings, now);
}

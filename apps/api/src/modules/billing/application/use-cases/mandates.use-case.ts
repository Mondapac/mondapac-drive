import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MethodSetup } from '../../../../platform/payments/payment-gateway';
import { PAYMENT_MANAGE, PAYMENT_VIEW } from '../../contracts/permissions';
import type { PaymentApproval } from '../../domain/approval';
import type { Charge } from '../../domain/charge';
import {
  openAccount,
  type ManualHold,
  type PaymentAccount,
  type PaymentMethod,
} from '../../domain/payment-account';
import {
  creditHoldSetAudit,
  paymentAccountOpenedAudit,
  paymentMethodsChangedAudit,
} from '../../domain/payment-audit-actions';
import type { WalletEntry } from '../../domain/wallet';
import { adminOf } from '../callers';
import { ACCESS_DENIED, refusingBrokenRules, type BillingFailure } from '../failure';
import type { PaymentsDependencies } from '../payments-ports';
import {
  ACCOUNT_NOT_FOUND,
  addressFor,
  allowedKinds,
  creditPositionOf,
  ensureCustomer,
  gatewayFailure,
  reviewAccount,
  syncMethods,
  unitValue,
} from '../payments-support';

// Merchants' payment accounts and saved methods (package 105, the "mandates" of handoff 105): a
// card or a BECS Direct Debit mandate is saved at the gateway's own page or card form; Drive keeps
// the reference, the brand and the last four digits.

/** The most accounts the list answers. */
export const MAX_ACCOUNT_ROWS = 500;
const RECENT_CHARGES = 50;
const RECENT_ENTRIES = 50;

export interface MerchantRef {
  readonly merchantId: string;
}

/** One account with what its page shows. */
export interface PaymentAccountDetail {
  readonly account: PaymentAccount;
  readonly methods: readonly PaymentMethod[];
  readonly walletBalance: bigint;
  readonly openFees: bigint;
  readonly unpaid: bigint;
  readonly charges: readonly Charge[];
  readonly walletEntries: readonly WalletEntry[];
  readonly approvals: readonly PaymentApproval[];
  /** Whether the account's gateway has credentials in this deployment. */
  readonly gatewayReady: boolean;
}

async function detailOf(
  deps: PaymentsDependencies,
  context: CallContext,
  account: PaymentAccount,
): Promise<PaymentAccountDetail> {
  const { market } = context;
  const position = await creditPositionOf(deps, market, account, deps.clock.now());
  return {
    account,
    methods: await deps.payments.methodsOf(market, account.id),
    walletBalance: position.walletBalance,
    openFees: position.openFees,
    unpaid: position.unpaid,
    charges: await deps.payments.charges(market, {
      merchantId: account.merchantId,
      limit: RECENT_CHARGES,
    }),
    walletEntries: await deps.payments.walletEntries(market, account.id, RECENT_ENTRIES),
    approvals: await deps.payments.approvals(market, { merchantId: account.merchantId, limit: 50 }),
    gatewayReady: deps.gateways.get(account.gateway).enabled,
  };
}

/** The accounts of the Market, held ones first. Rule `[billing.payment.view]`. */
export class ListPaymentAccounts extends UseCase<
  { readonly held?: boolean },
  readonly PaymentAccount[],
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.list-payment-accounts',
    rule: { kind: 'permissions', allOf: [PAYMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly held?: boolean }) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<readonly PaymentAccount[], BillingFailure>> =>
        ok(
          await this.deps.payments.listAccounts(market, {
            ...(input.held === undefined ? {} : { held: input.held }),
            limit: MAX_ACCOUNT_ROWS,
          }),
        ),
      { readOnly: true },
    );
  }
}

/** One merchant's account, methods, wallet, charges and requests. Rule `[billing.payment.view]`. */
export class ViewPaymentAccount extends UseCase<MerchantRef, PaymentAccountDetail, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.view-payment-account',
    rule: { kind: 'permissions', allOf: [PAYMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MerchantRef) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        return ok(await detailOf(this.deps, context, account));
      },
      { readOnly: true },
    );
  }
}

const NO_GATEWAY: BillingFailure = Object.freeze({
  code: 'payments.no-gateway',
  message: 'No payment gateway of this Market is set up in this deployment',
});
const ALREADY_OPEN: BillingFailure = Object.freeze({
  code: 'payments.account-exists',
  message: 'The merchant already has a payment account',
});

/**
 * Opens a merchant's payment account on the Market's defaults (Settings > Payments): the first
 * of its gateways this deployment can reach, its terms, days and credit limit; automatic charge
 * on for postpaid. Changing them later takes two admins. Creates the gateway's customer (a
 * failure leaves the account without one; adding a method tries again). Audited. Rule
 * `[billing.payment.manage]`.
 */
export class OpenPaymentAccount extends UseCase<MerchantRef, PaymentAccountDetail, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.open-payment-account',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: MerchantRef) {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const configured = this.deps.gateways.configured();
    const gateway = settings.payments.gateways.find((id) => configured.includes(id));
    if (gateway === undefined) return err(NO_GATEWAY);
    const opened = await refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<PaymentAccount, BillingFailure>> => {
          const account = openAccount({
            id: this.deps.ids.next<'PaymentAccount'>(),
            merchantId: input.merchantId,
            currency: settings.currency,
            now: this.deps.clock.now(),
            gateway,
            terms: settings.payments.defaultTerms,
            termsDays: settings.payments.termsDays,
            creditLimit: BigInt(settings.payments.creditLimit),
            autoCharge: settings.payments.defaultTerms === 'postpaid',
          });
          if (!(await this.deps.payments.insertAccount(market, account))) return err(ALREADY_OPEN);
          await this.deps.audit.record(
            context,
            paymentAccountOpenedAudit.entry(account.id as Id, {
              after: {
                merchantId: account.merchantId as Id,
                gateway: account.gateway,
                terms: account.terms,
              },
            }),
          );
          return ok(account);
        },
      ),
    );
    if (!opened.ok) return opened;
    // The customer is best effort here: without it the account stays usable for wallet terms.
    const withCustomer = await ensureCustomer(this.deps, market, opened.value);
    const account = withCustomer.ok ? withCustomer.value : opened.value;
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await detailOf(this.deps, context, account)),
      {
        readOnly: true,
      },
    );
  }
}

export interface StartedSetup {
  readonly setup: MethodSetup;
}

const NO_METHOD_KIND: BillingFailure = Object.freeze({
  code: 'payments.no-method-kind',
  message: "The account's gateway takes none of the methods this Market allows",
});

/**
 * Starts adding a method: Stripe answers its hosted page (card or BECS Direct Debit, which shows
 * and records the mandate), Square the card form's ids. The merchant comes back to the Market's
 * return address; the gateway's webhook (or a refresh) brings the method in. Audited. Rule
 * `[billing.payment.manage]`.
 */
export class StartMethodSetup extends UseCase<MerchantRef, StartedSetup, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.start-method-setup',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: MerchantRef) {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const stored = await unitValue(
      this.deps.unitOfWork,
      market,
      () => this.deps.payments.accountOf(market, input.merchantId),
      { readOnly: true },
    );
    if (stored === undefined) return err(ACCOUNT_NOT_FOUND);
    const kinds = allowedKinds(this.deps, settings, stored.gateway);
    if (kinds.length === 0) return err(NO_METHOD_KIND);
    const account = await ensureCustomer(this.deps, market, stored);
    if (!account.ok) return account;
    const started = await this.deps.gateways.get(account.value.gateway).startMethodSetup({
      customerRef: account.value.customerRef ?? '',
      kinds,
      currency: account.value.currency,
      returnUrl: addressFor(settings.payments.setupReturnUrl, input.merchantId),
      cancelUrl: addressFor(settings.payments.setupCancelUrl, input.merchantId),
      metadata: {
        merchantId: input.merchantId,
        accountId: account.value.id,
        marketId: market.marketId,
      },
    });
    if (!started.ok) return err(gatewayFailure(started.error.code));
    await unitValue(this.deps.unitOfWork, market, () =>
      this.deps.audit.record(
        context,
        paymentMethodsChangedAudit.entry(account.value.id as Id, {
          after: { merchantId: input.merchantId as Id, change: 'setup-started', methodId: null },
        }),
      ),
    );
    return ok({ setup: started.value });
  }
}

export interface AttachMethodInput extends MerchantRef {
  /** The card form's token (Square), or a Stripe `pm_` id. */
  readonly sourceToken: string;
}

/** Saves a method from the gateway's card-form token. Audited. Rule `[billing.payment.manage]`. */
export class AttachPaymentMethod extends UseCase<
  AttachMethodInput,
  PaymentAccountDetail,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.attach-payment-method',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: AttachMethodInput) {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const stored = await unitValue(
      this.deps.unitOfWork,
      market,
      () => this.deps.payments.accountOf(market, input.merchantId),
      { readOnly: true },
    );
    if (stored === undefined) return err(ACCOUNT_NOT_FOUND);
    const account = await ensureCustomer(this.deps, market, stored);
    if (!account.ok) return account;
    const gateway = this.deps.gateways.get(account.value.gateway);
    const attached = await gateway.attachMethod({
      customerRef: account.value.customerRef ?? '',
      sourceToken: input.sourceToken,
      idempotencyKey: `attach:${account.value.id}:${input.sourceToken.slice(-24)}`,
    });
    if (!attached.ok) return err(gatewayFailure(attached.error.code));
    if (!allowedKinds(this.deps, settings, account.value.gateway).includes(attached.value.kind)) {
      await gateway.detachMethod({
        customerRef: account.value.customerRef ?? '',
        methodRef: attached.value.ref,
      });
      return err(NO_METHOD_KIND);
    }
    const listed = await gateway.listMethods(account.value.customerRef ?? '');
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const current = await this.deps.payments.accountById(market, account.value.id);
        if (current === undefined) return err(ACCOUNT_NOT_FOUND);
        const all = listed.ok ? listed.value : [attached.value];
        const synced = await syncMethods(
          this.deps,
          market,
          current,
          all,
          allowedKinds(this.deps, settings, current.gateway),
        );
        const method = synced.methods.find((row) => row.ref === attached.value.ref);
        await this.deps.audit.record(
          context,
          paymentMethodsChangedAudit.entry(current.id as Id, {
            after: {
              merchantId: current.merchantId as Id,
              change: 'added',
              methodId: method === undefined ? null : (method.id as Id),
            },
          }),
        );
        return ok(await detailOf(this.deps, context, synced.account));
      },
    );
  }
}

/**
 * Reads the account's methods again from the gateway (after the merchant came back from its
 * page). Rule `[billing.payment.manage]`.
 */
export class RefreshPaymentMethods extends UseCase<
  MerchantRef,
  PaymentAccountDetail,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.refresh-payment-methods',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: MerchantRef) {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const stored = await unitValue(
      this.deps.unitOfWork,
      market,
      () => this.deps.payments.accountOf(market, input.merchantId),
      { readOnly: true },
    );
    if (stored === undefined) return err(ACCOUNT_NOT_FOUND);
    if (stored.customerRef === null) {
      return this.deps.unitOfWork.run(
        market,
        async () => ok(await detailOf(this.deps, context, stored)),
        {
          readOnly: true,
        },
      );
    }
    const listed = await this.deps.gateways.get(stored.gateway).listMethods(stored.customerRef);
    if (!listed.ok) return err(gatewayFailure(listed.error.code));
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const current = await this.deps.payments.accountById(market, stored.id);
        if (current === undefined) return err(ACCOUNT_NOT_FOUND);
        const synced = await syncMethods(
          this.deps,
          market,
          current,
          listed.value,
          allowedKinds(this.deps, settings, current.gateway),
        );
        return ok(await detailOf(this.deps, context, synced.account));
      },
    );
  }
}

export interface MethodRef extends MerchantRef {
  readonly methodId: string;
}

const METHOD_NOT_FOUND: BillingFailure = Object.freeze({
  code: 'payments.method-not-found',
  message: 'No such saved method',
});

/** Makes a saved method the one charges use. Audited. Rule `[billing.payment.manage]`. */
export class SetDefaultPaymentMethod extends UseCase<
  MethodRef,
  PaymentAccountDetail,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.set-default-payment-method',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MethodRef) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        const methods = await this.deps.payments.methodsOf(market, account.id);
        if (!methods.some((method) => method.id === input.methodId)) return err(METHOD_NOT_FOUND);
        const next: PaymentAccount = {
          ...account,
          defaultMethodId: input.methodId,
          updatedAt: this.deps.clock.now(),
          version: account.version + 1,
        };
        await this.deps.payments.saveAccount(market, next);
        await this.deps.audit.record(
          context,
          paymentMethodsChangedAudit.entry(account.id as Id, {
            after: {
              merchantId: account.merchantId as Id,
              change: 'default-set',
              methodId: input.methodId as Id,
            },
          }),
        );
        return ok(await detailOf(this.deps, context, next));
      },
    );
  }
}

/**
 * Removes a saved method at the gateway and here; charges already scheduled with it fail their
 * next try. Audited. Rule `[billing.payment.manage]`.
 */
export class RemovePaymentMethod extends UseCase<MethodRef, PaymentAccountDetail, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.remove-payment-method',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: MethodRef) {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { market } = context;
    const found = await unitValue(
      this.deps.unitOfWork,
      market,
      async () => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        const method =
          account === undefined
            ? undefined
            : (await this.deps.payments.methodsOf(market, account.id)).find(
                (row) => row.id === input.methodId,
              );
        return { account, method };
      },
      { readOnly: true },
    );
    if (found.account === undefined) return err(ACCOUNT_NOT_FOUND);
    if (found.method === undefined) return err(METHOD_NOT_FOUND);
    const { account, method } = found;
    if (account.customerRef !== null) {
      const removed = await this.deps.gateways
        .get(account.gateway)
        .detachMethod({ customerRef: account.customerRef, methodRef: method.ref });
      if (!removed.ok) return err(gatewayFailure(removed.error.code));
    }
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const now = this.deps.clock.now();
        await this.deps.payments.removeMethod(market, method.id, now);
        let current = (await this.deps.payments.accountById(market, account.id)) ?? account;
        if (current.defaultMethodId === method.id) {
          const left = await this.deps.payments.methodsOf(market, current.id);
          current = {
            ...current,
            defaultMethodId: left[0]?.id ?? null,
            updatedAt: now,
            version: current.version + 1,
          };
          await this.deps.payments.saveAccount(market, current);
        }
        await this.deps.audit.record(
          context,
          paymentMethodsChangedAudit.entry(account.id as Id, {
            after: {
              merchantId: account.merchantId as Id,
              change: 'removed',
              methodId: method.id as Id,
            },
          }),
        );
        return ok(await detailOf(this.deps, context, current));
      },
    );
  }
}

export interface SetCreditHoldInput extends MerchantRef {
  /** `hold`: stop bookings whatever the rules say; `release`: allow them; `none`: the rules decide. */
  readonly hold: ManualHold;
  readonly reason: string;
}

/**
 * An admin's hand on the merchant's bookings (owner rule 2: manual always wins). One admin,
 * audited: stopping or allowing bookings moves no money. Rule `[billing.payment.manage]`.
 */
export class SetCreditHold extends UseCase<
  SetCreditHoldInput,
  PaymentAccountDetail,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.set-credit-hold',
    rule: { kind: 'permissions', allOf: [PAYMENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SetCreditHoldInput) {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PaymentAccountDetail, BillingFailure>> => {
        const account = await this.deps.payments.accountOf(market, input.merchantId);
        if (account === undefined) return err(ACCOUNT_NOT_FOUND);
        const now = this.deps.clock.now();
        const next = await reviewAccount(this.deps, context, account, settings, now, {
          hold: input.hold,
          reason: input.hold === 'none' ? null : input.reason,
        });
        await this.deps.audit.record(
          context,
          creditHoldSetAudit.entry(account.id as Id, {
            before: { manualHold: account.manualHold, held: account.held },
            after: { manualHold: next.manualHold, held: next.held },
          }),
        );
        return ok(await detailOf(this.deps, context, next));
      },
    );
  }
}

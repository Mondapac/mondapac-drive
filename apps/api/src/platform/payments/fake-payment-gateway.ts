import { createHmac, timingSafeEqual } from 'node:crypto';
import { err, ok, type Money, type Result, type Temporal } from '@mondapac-drive/shared-kernel';
import { jsonObject, text } from './http';
import {
  PROVIDER_REF,
  UUID,
  type ChargeOutcome,
  type GatewayId,
  type GatewayRefusal,
  type MethodKind,
  type PaymentEvent,
  type PaymentGateway,
  type SavedMethod,
  type WebhookRefusal,
} from './payment-gateway';

/** The key the fake signs its webhooks with (development and tests only). */
export const FAKE_WEBHOOK_KEY = 'fake-gateway-webhook-key';

/**
 * Tokens of the fake's card form: a card that pays, one that is declined, one that asks for
 * authentication (declined off session), and a bank account whose debit stays `processing`.
 */
export const FAKE_TOKENS = {
  card: 'fake_tok_card_ok',
  declined: 'fake_tok_card_declined',
  authentication: 'fake_tok_card_auth',
  becs: 'fake_tok_becs_ok',
} as const;

/** A failure code as Drive stores it: short, lower-case, dotted. */
function failureCodeOf(value: string | undefined): string {
  return value !== undefined && /^[a-z0-9_.-]{1,64}$/.test(value) ? value : 'fake.failed';
}

/** Signs a fake webhook body: the `x-fake-signature` header. */
export function signFakeWebhook(body: string): string {
  return createHmac('sha256', FAKE_WEBHOOK_KEY).update(body).digest('hex');
}

interface FakeCharge {
  readonly ref: string;
  readonly amount: Money;
  status: ChargeOutcome['status'];
  readonly idempotencyKey: string;
}

/**
 * An in-process {@link PaymentGateway} for development and tests (`PAYMENTS_FAKE_GATEWAY=true`,
 * refused in production). It keeps customers, methods and charges in memory, answers each
 * idempotency key once, and lets a test set the next answer with {@link failNext}. Its method
 * setup saves a test card at once and answers a page that does not exist.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly enabled = true;
  readonly methodKinds: readonly MethodKind[] = ['card', 'becs'];

  readonly customers = new Map<string, SavedMethod[]>();
  readonly charges = new Map<string, FakeCharge>();
  readonly refunds: { readonly ref: string; readonly chargeRef: string; readonly amount: Money }[] =
    [];
  readonly calls: string[] = [];
  #sequence = 0;
  #failNext: GatewayRefusal | undefined;
  readonly #byKey = new Map<string, unknown>();

  /** `id` other than `fake` stands the fake in for a real gateway (database tests only). */
  constructor(readonly id: GatewayId = 'fake') {}

  /** The next call refuses with this (once). */
  failNext(refusal: GatewayRefusal): void {
    this.#failNext = refusal;
  }

  private next(prefix: string): string {
    this.#sequence += 1;
    return `${prefix}_${this.#sequence.toString().padStart(6, '0')}`;
  }

  private refused(call: string): GatewayRefusal | undefined {
    this.calls.push(call);
    const refusal = this.#failNext;
    this.#failNext = undefined;
    return refusal;
  }

  private once<T>(key: string, make: () => T): T {
    if (this.#byKey.has(key)) return this.#byKey.get(key) as T;
    const made = make();
    this.#byKey.set(key, made);
    return made;
  }

  createCustomer(request: { readonly idempotencyKey: string }) {
    const refusal = this.refused('createCustomer');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const customerRef = this.once(`customer:${request.idempotencyKey}`, () => {
      const id = this.next('fcus');
      this.customers.set(id, []);
      return id;
    });
    return Promise.resolve(ok({ customerRef }));
  }

  startMethodSetup(request: {
    readonly customerRef: string;
    readonly kinds: readonly MethodKind[];
  }) {
    const refusal = this.refused('startMethodSetup');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const methods = this.customers.get(request.customerRef);
    if (methods === undefined)
      return Promise.resolve(err({ code: 'fake.no-customer', transient: false }));
    const kind: MethodKind = request.kinds.includes('card') ? 'card' : 'becs';
    methods.push(this.method(kind === 'card' ? FAKE_TOKENS.card : FAKE_TOKENS.becs));
    return Promise.resolve(
      ok({
        kind: 'redirect' as const,
        url: `https://fake-gateway.invalid/setup/${request.customerRef}`,
        expiresAt: null,
      }),
    );
  }

  private method(token: string): SavedMethod {
    const kind: MethodKind = token === FAKE_TOKENS.becs ? 'becs' : 'card';
    const ref = `${this.next(kind === 'card' ? 'fcard' : 'fbecs')}_${token.replace('fake_tok_', '')}`;
    return kind === 'card'
      ? { ref, kind, brand: 'visa', last4: '4242', expMonth: 12, expYear: 2034 }
      : { ref, kind, brand: null, last4: '3456', expMonth: null, expYear: null };
  }

  attachMethod(request: {
    readonly customerRef: string;
    readonly sourceToken: string;
    readonly idempotencyKey: string;
  }) {
    const refusal = this.refused('attachMethod');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const methods = this.customers.get(request.customerRef);
    if (methods === undefined)
      return Promise.resolve(err({ code: 'fake.no-customer', transient: false }));
    if (!(Object.values(FAKE_TOKENS) as string[]).includes(request.sourceToken)) {
      return Promise.resolve(err({ code: 'fake.bad-token', transient: false }));
    }
    const method = this.once(`attach:${request.idempotencyKey}`, () => {
      const made = this.method(request.sourceToken);
      methods.push(made);
      return made;
    });
    return Promise.resolve(ok(method));
  }

  listMethods(customerRef: string): Promise<Result<readonly SavedMethod[], GatewayRefusal>> {
    const refusal = this.refused('listMethods');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    return Promise.resolve(ok([...(this.customers.get(customerRef) ?? [])]));
  }

  detachMethod(request: { readonly customerRef: string; readonly methodRef: string }) {
    const refusal = this.refused('detachMethod');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const methods = this.customers.get(request.customerRef) ?? [];
    const index = methods.findIndex((method) => method.ref === request.methodRef);
    if (index >= 0) methods.splice(index, 1);
    return Promise.resolve(ok(undefined));
  }

  charge(request: Parameters<PaymentGateway['charge']>[0]) {
    const refusal = this.refused('charge');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const outcome = this.once(`charge:${request.idempotencyKey}`, (): ChargeOutcome => {
      const ref = this.next('fpay');
      const declined = request.methodRef.endsWith('card_declined');
      const authentication = request.methodRef.endsWith('card_auth');
      const status: ChargeOutcome['status'] =
        declined || authentication
          ? 'failed'
          : request.methodKind === 'becs'
            ? 'processing'
            : 'succeeded';
      this.charges.set(ref, {
        ref,
        amount: request.amount,
        status,
        idempotencyKey: request.idempotencyKey,
      });
      return {
        chargeRef: ref,
        status,
        ...(declined ? { failureCode: 'fake.card_declined' } : {}),
        ...(authentication ? { failureCode: 'fake.authentication_required' } : {}),
      };
    });
    return Promise.resolve(ok(outcome));
  }

  /** Settles a processing charge, as the provider would days later. */
  settle(chargeRef: string, status: 'succeeded' | 'failed'): void {
    const charge = this.charges.get(chargeRef);
    if (charge !== undefined) charge.status = status;
  }

  chargeStatus(chargeRef: string) {
    const refusal = this.refused('chargeStatus');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const charge = this.charges.get(chargeRef);
    if (charge === undefined)
      return Promise.resolve(err({ code: 'fake.no-charge', transient: false }));
    return Promise.resolve(
      ok({
        chargeRef,
        status: charge.status,
        ...(charge.status === 'failed' ? { failureCode: 'fake.card_declined' } : {}),
      }),
    );
  }

  refund(request: Parameters<PaymentGateway['refund']>[0]) {
    const refusal = this.refused('refund');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const answer = this.once(`refund:${request.idempotencyKey}`, () => {
      const ref = this.next('fref');
      this.refunds.push({ ref, chargeRef: request.chargeRef, amount: request.amount });
      return { refundRef: ref, status: 'succeeded' as const };
    });
    return Promise.resolve(ok(answer));
  }

  startPayment(request: Parameters<PaymentGateway['startPayment']>[0]) {
    const refusal = this.refused('startPayment');
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    const paymentRef = this.once(`payment:${request.idempotencyKey}`, () => this.next('fses'));
    return Promise.resolve(
      ok({ paymentRef, url: `https://fake-gateway.invalid/pay/${paymentRef}` }),
    );
  }

  /**
   * A fake webhook is the {@link PaymentEvent} itself as JSON (amounts as text), signed with
   * {@link signFakeWebhook} in `x-fake-signature`.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
    now: Temporal.Instant,
  ): Result<PaymentEvent, WebhookRefusal> {
    void now;
    const header = headers['x-fake-signature'];
    if (header === undefined || !/^[0-9a-f]{64}$/.test(header)) return err('signature-invalid');
    const expected = Buffer.from(signFakeWebhook(rawBody.toString('utf8')), 'hex');
    if (!timingSafeEqual(Buffer.from(header, 'hex'), expected)) return err('signature-invalid');
    const body = jsonObject(rawBody.toString('utf8'));
    const id = text(body?.id);
    const type = text(body?.type);
    const kind = text(body?.kind);
    if (body === undefined || id === undefined || type === undefined || kind === undefined) {
      return err('payload-invalid');
    }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return err('payload-invalid');
    const refOk = (value: unknown) => typeof value === 'string' && PROVIDER_REF.test(value);
    switch (kind) {
      case 'charge-succeeded':
      case 'charge-failed':
        if (!refOk(body.chargeRef)) return err('payload-invalid');
        return ok({
          id,
          type,
          kind,
          chargeRef: body.chargeRef as string,
          ...(typeof body.chargeId === 'string' && UUID.test(body.chargeId)
            ? { chargeId: body.chargeId }
            : {}),
          ...(typeof body.attempt === 'number' &&
          Number.isInteger(body.attempt) &&
          body.attempt >= 1 &&
          body.attempt <= 99
            ? { attempt: body.attempt }
            : {}),
          ...(kind === 'charge-failed'
            ? { failureCode: failureCodeOf(text(body.failureCode)) }
            : {}),
        });
      case 'refund-settled':
        if (!refOk(body.refundRef) || (body.status !== 'succeeded' && body.status !== 'failed')) {
          return err('payload-invalid');
        }
        return ok({ id, type, kind, refundRef: body.refundRef as string, status: body.status });
      case 'methods-changed':
        if (!refOk(body.customerRef)) return err('payload-invalid');
        return ok({ id, type, kind, customerRef: body.customerRef as string });
      default:
        return ok({ id, type, kind: 'ignored' });
    }
  }
}

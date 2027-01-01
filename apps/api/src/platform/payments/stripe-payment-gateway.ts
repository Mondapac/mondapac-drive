import { timingSafeEqual } from 'node:crypto';
import { err, ok, Temporal, type Result } from '@mondapac-drive/shared-kernel';
import type { ProviderSecret } from '../config/payment-provider';
import {
  fetchTransport,
  jsonObject,
  objectOf,
  text,
  whole,
  type HttpResponse,
  type HttpTransport,
} from './http';
import {
  PROVIDER_REF,
  UNSUPPORTED_CURRENCIES,
  UUID,
  type ChargeOutcome,
  type GatewayChargeStatus,
  type GatewayRefusal,
  type MethodKind,
  type PaymentEvent,
  type PaymentGateway,
  type SavedMethod,
  type WebhookRefusal,
} from './payment-gateway';

const API = 'https://api.stripe.com/v1';

/** How far a signature's timestamp may be from now, either way (Stripe's default). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const MAX_SIGNATURES = 8;
/** Methods per page of a customer's list (Stripe's maximum): more are not read. */
const METHOD_PAGE = 100;

/** Stripe's name of each method kind. */
const STRIPE_TYPE: Readonly<Record<MethodKind, string>> = {
  card: 'card',
  becs: 'au_becs_debit',
};

interface FormFields {
  readonly [key: string]: string | FormFields | readonly string[];
}

/** Stripe's form encoding: nested keys in brackets, arrays as `key[0]`. */
function form(fields: FormFields, params = new URLSearchParams(), prefix = ''): string {
  for (const [key, value] of Object.entries(fields)) {
    const name = prefix === '' ? key : `${prefix}[${key}]`;
    if (typeof value === 'string') params.append(name, value);
    else if (Array.isArray(value)) {
      (value as readonly string[]).forEach((item, index) =>
        params.append(`${name}[${index}]`, item),
      );
    } else form(value as FormFields, params, name);
  }
  return params.toString();
}

/**
 * A refusal from Stripe's answer: its decline or error code, never its message. 429, 5xx, 409
 * and an idempotency error are transient: the same key may be sent again.
 */
function refusalOf(response: HttpResponse): GatewayRefusal {
  const error = objectOf(jsonObject(response.body)?.error);
  const raw = text(error?.decline_code) ?? text(error?.code) ?? text(error?.type);
  const code = raw !== undefined && /^[a-z0-9_]{1,48}$/.test(raw) ? raw : 'unknown';
  const transient =
    response.status === 429 ||
    response.status >= 500 ||
    response.status === 409 ||
    code === 'idempotency_error' ||
    code === 'lock_timeout';
  return { code: `stripe.${code}`, transient };
}

const MALFORMED: GatewayRefusal = Object.freeze({
  code: 'stripe.malformed-answer',
  transient: true,
});

const ref = (value: unknown): string | undefined => {
  const found = text(value);
  return found !== undefined && PROVIDER_REF.test(found) ? found : undefined;
};

/** A payment intent's state, as a charge outcome. */
function intentOutcome(intent: Record<string, unknown>): ChargeOutcome | undefined {
  const id = ref(intent.id);
  const status = text(intent.status);
  if (id === undefined || status === undefined) return undefined;
  const mapped: GatewayChargeStatus =
    status === 'succeeded'
      ? 'succeeded'
      : status === 'processing' || status === 'requires_capture'
        ? 'processing'
        : 'failed';
  if (mapped !== 'failed') return { chargeRef: id, status: mapped };
  const lastError = objectOf(intent.last_payment_error);
  const raw =
    status === 'requires_action'
      ? 'authentication_required'
      : (text(lastError?.decline_code) ?? text(lastError?.code) ?? status);
  const code = /^[a-z0-9_]{1,48}$/.test(raw) ? raw : 'unknown';
  return { chargeRef: id, status: 'failed', failureCode: `stripe.${code}` };
}

/** One saved method as Stripe lists it, when it is a kind Drive charges. */
function methodOf(item: unknown): SavedMethod | undefined {
  const method = objectOf(item);
  const id = ref(method?.id);
  if (method === undefined || id === undefined || !id.startsWith('pm_')) return undefined;
  if (method.type === 'card') {
    const card = objectOf(method.card);
    return {
      ref: id,
      kind: 'card',
      brand: safeWord(text(card?.brand)),
      last4: lastFour(text(card?.last4)),
      expMonth: whole(card?.exp_month) ?? null,
      expYear: whole(card?.exp_year) ?? null,
    };
  }
  if (method.type === 'au_becs_debit') {
    const bank = objectOf(method.au_becs_debit);
    return {
      ref: id,
      kind: 'becs',
      brand: null,
      last4: lastFour(text(bank?.last4)),
      expMonth: null,
      expYear: null,
    };
  }
  return undefined;
}

const safeWord = (value: string | undefined): string | null =>
  value !== undefined && /^[a-z_]{1,24}$/.test(value) ? value : null;
const lastFour = (value: string | undefined): string | null =>
  value !== undefined && /^[0-9]{4}$/.test(value) ? value : null;

/** The Drive charge id a Stripe object carries in its metadata. */
function chargeIdOf(object: Record<string, unknown>): string | undefined {
  const value = objectOf(object.metadata)?.chargeId;
  return typeof value === 'string' && UUID.test(value) ? value : undefined;
}

/** The Drive try number a Stripe object carries in its metadata. */
function attemptOf(object: Record<string, unknown>): number | undefined {
  const value = objectOf(object.metadata)?.attempt;
  return typeof value === 'string' && /^[1-9][0-9]?$/.test(value) ? Number(value) : undefined;
}

/** Drive's ids in a one-off payment's metadata: short ids and codes only. */
function metadataOf(object: Record<string, unknown>): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [key, value] of Object.entries(objectOf(object.metadata) ?? {})) {
    if (
      /^[A-Za-z]{1,32}$/.test(key) &&
      typeof value === 'string' &&
      /^[A-Za-z0-9_.:-]{1,64}$/.test(value)
    ) {
      found[key] = value;
    }
  }
  return found;
}

/**
 * {@link PaymentGateway} on Stripe: customers, Checkout in setup mode to save a card or a BECS
 * Direct Debit mandate (Stripe shows and keeps the mandate), off-session payment intents, refunds,
 * and Checkout in payment mode for a one-off payment. Speaks Stripe's REST API through an
 * injected transport (a fake in tests). Every create carries the caller's idempotency key.
 */
export class StripePaymentGateway implements PaymentGateway {
  readonly id = 'stripe' as const;
  readonly enabled = true;
  readonly methodKinds: readonly MethodKind[] = ['card', 'becs'];

  constructor(
    private readonly secretKey: ProviderSecret,
    private readonly webhookSecrets: readonly ProviderSecret[],
    private readonly transport: HttpTransport = fetchTransport,
  ) {}

  async createCustomer(request: {
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }) {
    const answer = await this.send(
      'POST',
      '/customers',
      { metadata: request.metadata },
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const id = ref(answer.value.id);
    return id === undefined ? err(MALFORMED) : ok({ customerRef: id });
  }

  async startMethodSetup(request: {
    readonly customerRef: string;
    readonly kinds: readonly MethodKind[];
    readonly currency: string;
    readonly returnUrl: string;
    readonly cancelUrl: string;
    readonly metadata: Readonly<Record<string, string>>;
  }) {
    const kinds = request.kinds.filter((kind) => this.methodKinds.includes(kind));
    if (kinds.length === 0) return err({ code: 'stripe.no-method-kind', transient: false });
    const answer = await this.send('POST', '/checkout/sessions', {
      mode: 'setup',
      customer: request.customerRef,
      currency: request.currency.toLowerCase(),
      payment_method_types: kinds.map((kind) => STRIPE_TYPE[kind]),
      success_url: request.returnUrl,
      cancel_url: request.cancelUrl,
      metadata: request.metadata,
      setup_intent_data: { metadata: request.metadata },
    });
    if (!answer.ok) return answer;
    const url = text(answer.value.url);
    const expiresAt = whole(answer.value.expires_at);
    if (url === undefined || !url.startsWith('https://checkout.stripe.com/')) return err(MALFORMED);
    return ok({
      kind: 'redirect' as const,
      url,
      expiresAt:
        expiresAt === undefined ? null : Temporal.Instant.fromEpochMilliseconds(expiresAt * 1000),
    });
  }

  async attachMethod(request: {
    readonly customerRef: string;
    readonly sourceToken: string;
    readonly idempotencyKey: string;
  }) {
    if (!/^pm_[A-Za-z0-9]{1,100}$/.test(request.sourceToken)) {
      return err({ code: 'stripe.bad-method-token', transient: false });
    }
    const answer = await this.send(
      'POST',
      `/payment_methods/${request.sourceToken}/attach`,
      { customer: request.customerRef },
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const method = methodOf(answer.value);
    return method === undefined
      ? err({ code: 'stripe.unsupported-method', transient: false })
      : ok(method);
  }

  async listMethods(customerRef: string): Promise<Result<readonly SavedMethod[], GatewayRefusal>> {
    const query = new URLSearchParams({ limit: String(METHOD_PAGE) });
    const answer = await this.send(
      'GET',
      `/customers/${encodeURIComponent(customerRef)}/payment_methods?${query.toString()}`,
    );
    if (!answer.ok) return answer;
    const data = answer.value.data;
    if (!Array.isArray(data)) return err(MALFORMED);
    return ok(data.map(methodOf).filter((method): method is SavedMethod => method !== undefined));
  }

  async detachMethod(request: { readonly customerRef: string; readonly methodRef: string }) {
    const answer = await this.send(
      'POST',
      `/payment_methods/${encodeURIComponent(request.methodRef)}/detach`,
      {},
    );
    if (answer.ok) return ok(undefined);
    // Already detached (or never this customer's): nothing to remove.
    return answer.error.code === 'stripe.resource_missing' ||
      answer.error.code === 'stripe.payment_method_unexpected_state'
      ? ok(undefined)
      : answer;
  }

  async charge(request: Parameters<PaymentGateway['charge']>[0]) {
    if (UNSUPPORTED_CURRENCIES.has(request.amount.currency) || request.amount.amount <= 0n) {
      return err({ code: 'stripe.unsupported-amount', transient: false });
    }
    const answer = await this.call(
      'POST',
      '/payment_intents',
      {
        amount: request.amount.amount.toString(),
        currency: request.amount.currency.toLowerCase(),
        customer: request.customerRef,
        payment_method: request.methodRef,
        payment_method_types: [STRIPE_TYPE[request.methodKind]],
        off_session: 'true',
        confirm: 'true',
        description: request.description.slice(0, 200),
        metadata: {
          ...request.metadata,
          chargeId: request.chargeId,
          attempt: String(request.attempt),
        },
      },
      request.idempotencyKey,
    );
    if (!answer.ok) {
      // A decline answers 402 with the intent it failed: a failed charge, not a lost answer.
      const intent = objectOf(answer.error.error?.payment_intent);
      const outcome = intent === undefined ? undefined : intentOutcome(intent);
      if (outcome !== undefined && outcome.status === 'failed') {
        return ok({ ...outcome, failureCode: answer.error.refusal.code });
      }
      return err(answer.error.refusal);
    }
    const outcome = intentOutcome(answer.value);
    return outcome === undefined ? err(MALFORMED) : ok(outcome);
  }

  async chargeStatus(chargeRef: string) {
    const answer = await this.send('GET', `/payment_intents/${encodeURIComponent(chargeRef)}`);
    if (!answer.ok) return answer;
    const outcome = intentOutcome(answer.value);
    return outcome === undefined ? err(MALFORMED) : ok(outcome);
  }

  async refund(request: Parameters<PaymentGateway['refund']>[0]) {
    if (request.amount.amount <= 0n)
      return err({ code: 'stripe.unsupported-amount', transient: false });
    const answer = await this.send(
      'POST',
      '/refunds',
      {
        payment_intent: request.chargeRef,
        amount: request.amount.amount.toString(),
        metadata: request.metadata,
      },
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const id = ref(answer.value.id);
    const status = text(answer.value.status);
    if (id === undefined || status === undefined) return err(MALFORMED);
    return ok({
      refundRef: id,
      status:
        status === 'succeeded'
          ? ('succeeded' as const)
          : status === 'failed' || status === 'canceled'
            ? ('failed' as const)
            : ('pending' as const),
    });
  }

  async startPayment(request: Parameters<PaymentGateway['startPayment']>[0]) {
    if (UNSUPPORTED_CURRENCIES.has(request.amount.currency) || request.amount.amount <= 0n) {
      return err({ code: 'stripe.unsupported-amount', transient: false });
    }
    const answer = await this.send(
      'POST',
      '/checkout/sessions',
      {
        mode: 'payment',
        line_items: {
          '0': {
            quantity: '1',
            price_data: {
              currency: request.amount.currency.toLowerCase(),
              unit_amount: request.amount.amount.toString(),
              product_data: { name: request.description.slice(0, 120) },
            },
          },
        },
        success_url: request.returnUrl,
        cancel_url: request.cancelUrl,
        metadata: request.metadata,
        payment_intent_data: { metadata: request.metadata },
      },
      request.idempotencyKey,
    );
    if (!answer.ok) return answer;
    const id = ref(answer.value.id);
    const url = text(answer.value.url);
    if (id === undefined || url === undefined || !url.startsWith('https://checkout.stripe.com/')) {
      return err(MALFORMED);
    }
    return ok({ paymentRef: id, url });
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
    now: Temporal.Instant,
  ): Result<PaymentEvent, WebhookRefusal> {
    const header = parseSignature(headers['stripe-signature']);
    if (header === undefined || this.webhookSecrets.length === 0) return err('signature-invalid');
    if (Math.abs(now.epochMilliseconds / 1000 - header.timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
      return err('signature-invalid');
    }
    const signed = Buffer.concat([Buffer.from(`${header.timestamp}.`, 'utf8'), rawBody]);
    const matches = this.webhookSecrets.some((secret) => {
      const expected = secret.sign(signed);
      return header.signatures.some(
        (signature) => signature.length === expected.length && timingSafeEqual(signature, expected),
      );
    });
    if (!matches) return err('signature-invalid');
    return stripeEvent(rawBody);
  }

  private async send(
    method: 'POST' | 'GET',
    path: string,
    fields?: FormFields,
    idempotencyKey?: string,
  ): Promise<Result<Record<string, unknown>, GatewayRefusal>> {
    const answer = await this.call(method, path, fields, idempotencyKey);
    return answer.ok ? answer : err(answer.error.refusal);
  }

  /** One request; a refusal keeps Stripe's error object (a decline carries its intent). */
  private async call(
    method: 'POST' | 'GET',
    path: string,
    fields?: FormFields,
    idempotencyKey?: string,
  ): Promise<Result<Record<string, unknown>, SendFailure>> {
    const body = fields === undefined ? undefined : form(fields);
    let response: HttpResponse;
    try {
      response = await this.transport({
        method,
        url: `${API}${path}`,
        headers: {
          authorization: `Bearer ${this.secretKey.reveal()}`,
          ...(body === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
          ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
        },
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      // A timeout or a lost connection: the request may have been applied; the same key is sent again.
      return err({ refusal: { code: 'stripe.unreachable', transient: true } });
    }
    if (response.status < 200 || response.status >= 300) {
      const error = objectOf(jsonObject(response.body)?.error);
      return err({ refusal: refusalOf(response), ...(error === undefined ? {} : { error }) });
    }
    const answer = jsonObject(response.body);
    return answer === undefined ? err({ refusal: MALFORMED }) : ok(answer);
  }
}

interface SendFailure {
  readonly refusal: GatewayRefusal;
  /** Stripe's error object. */
  readonly error?: Record<string, unknown>;
}

/** The `t` and every `v1` of a `Stripe-Signature` header; undefined when malformed. */
function parseSignature(
  header: string | undefined,
): { readonly timestamp: number; readonly signatures: readonly Buffer[] } | undefined {
  if (header === undefined || header.length > 2000) return undefined;
  let timestamp: number | undefined;
  const signatures: Buffer[] = [];
  for (const part of header.split(',')) {
    const [key, value, ...rest] = part.trim().split('=');
    if (value === undefined || rest.length > 0) return undefined;
    if (key === 't') {
      if (!/^[0-9]{1,12}$/.test(value)) return undefined;
      timestamp = Number(value);
    } else if (key === 'v1' && /^[0-9a-f]{64}$/.test(value)) {
      signatures.push(Buffer.from(value, 'hex'));
    }
  }
  if (timestamp === undefined || signatures.length === 0 || signatures.length > MAX_SIGNATURES) {
    return undefined;
  }
  return { timestamp, signatures };
}

/** Reads a verified Stripe event body. */
export function stripeEvent(rawBody: Buffer): Result<PaymentEvent, WebhookRefusal> {
  const event = jsonObject(rawBody.toString('utf8'));
  const id = text(event?.id);
  const type = text(event?.type);
  const object = objectOf(objectOf(event?.data)?.object);
  if (
    event === undefined ||
    id === undefined ||
    !/^evt_[A-Za-z0-9]{1,250}$/.test(id) ||
    type === undefined ||
    !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(type) ||
    type.length > 64 ||
    object === undefined
  ) {
    return err('payload-invalid');
  }
  const base = { id, type };
  switch (type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed': {
      const outcome = intentOutcome(object);
      if (outcome === undefined || outcome.chargeRef === null) return err('payload-invalid');
      const chargeId = chargeIdOf(object);
      const attempt = attemptOf(object);
      const ids = {
        ...(chargeId === undefined ? {} : { chargeId }),
        ...(attempt === undefined ? {} : { attempt }),
      };
      if (type === 'payment_intent.succeeded') {
        return ok({ ...base, kind: 'charge-succeeded', chargeRef: outcome.chargeRef, ...ids });
      }
      return ok({
        ...base,
        kind: 'charge-failed',
        chargeRef: outcome.chargeRef,
        ...ids,
        failureCode: outcome.failureCode ?? 'stripe.payment_failed',
      });
    }
    case 'refund.updated':
    case 'charge.refund.updated': {
      const refund = ref(object.id);
      const status = text(object.status);
      if (refund === undefined || status === undefined) return err('payload-invalid');
      if (status === 'succeeded')
        return ok({ ...base, kind: 'refund-settled', refundRef: refund, status: 'succeeded' });
      if (status === 'failed' || status === 'canceled') {
        return ok({ ...base, kind: 'refund-settled', refundRef: refund, status: 'failed' });
      }
      return ok({ ...base, kind: 'ignored' });
    }
    case 'checkout.session.completed': {
      if (object.mode === 'setup') {
        const customer = ref(object.customer);
        return customer === undefined
          ? err('payload-invalid')
          : ok({ ...base, kind: 'methods-changed', customerRef: customer });
      }
      if (object.mode === 'payment' && object.payment_status === 'paid') {
        const session = ref(object.id);
        return session === undefined
          ? err('payload-invalid')
          : ok({
              ...base,
              kind: 'payment-completed',
              paymentRef: session,
              metadata: metadataOf(object),
            });
      }
      return ok({ ...base, kind: 'ignored' });
    }
    case 'payment_method.attached':
    case 'payment_method.detached':
    case 'payment_method.updated': {
      // A detached method has no customer any more: nothing names whose list to refresh.
      const customer = ref(object.customer);
      return customer === undefined
        ? ok({ ...base, kind: 'ignored' })
        : ok({ ...base, kind: 'methods-changed', customerRef: customer });
    }
    default:
      return ok({ ...base, kind: 'ignored' });
  }
}

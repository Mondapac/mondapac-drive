import { createHmac, timingSafeEqual } from 'node:crypto';
import { err, ok, type Result, type Temporal } from '@mondapac-drive/shared-kernel';
import type { SquareConfig } from '../config/payment-gateways';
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
  type GatewayRefusal,
  type MethodKind,
  type PaymentEvent,
  type PaymentGateway,
  type SavedMethod,
  type WebhookRefusal,
} from './payment-gateway';

/** The API version every request names (Square-Version), so an answer's shape never drifts. */
export const SQUARE_API_VERSION = '2025-01-23';
const HOSTS = {
  sandbox: 'https://connect.squareupsandbox.com/v2',
  production: 'https://connect.squareup.com/v2',
} as const;
/** Square's longest idempotency key. */
const MAX_IDEMPOTENCY = 45;

const MALFORMED: GatewayRefusal = Object.freeze({
  code: 'square.malformed-answer',
  transient: true,
});

const ref = (value: unknown): string | undefined => {
  const found = text(value);
  return found !== undefined && PROVIDER_REF.test(found) ? found : undefined;
};

/** Square's first error code, lower case: `square.card_declined`. */
function refusalOf(response: HttpResponse): GatewayRefusal {
  const errors = jsonObject(response.body)?.errors;
  const first = Array.isArray(errors) ? objectOf(errors[0]) : undefined;
  const raw = text(first?.code)?.toLowerCase();
  const code = raw !== undefined && /^[a-z0-9_]{1,48}$/.test(raw) ? raw : 'unknown';
  const transient =
    response.status === 429 || response.status >= 500 || code === 'idempotency_key_reused';
  return { code: `square.${code}`, transient };
}

/** A Square payment as a charge outcome. */
function paymentOutcome(payment: Record<string, unknown>): ChargeOutcome | undefined {
  const id = ref(payment.id);
  const status = text(payment.status);
  if (id === undefined || status === undefined) return undefined;
  if (status === 'COMPLETED') return { chargeRef: id, status: 'succeeded' };
  if (status === 'APPROVED' || status === 'PENDING') return { chargeRef: id, status: 'processing' };
  return {
    chargeRef: id,
    status: 'failed',
    failureCode: `square.${status.toLowerCase().slice(0, 40)}`,
  };
}

function cardOf(item: unknown): SavedMethod | undefined {
  const card = objectOf(item);
  const id = ref(card?.id);
  if (card === undefined || id === undefined || card.enabled === false) return undefined;
  const brand = text(card.card_brand)?.toLowerCase();
  const last4 = text(card.last_4);
  return {
    ref: id,
    kind: 'card',
    brand: brand !== undefined && /^[a-z_]{1,24}$/.test(brand) ? brand : null,
    last4: last4 !== undefined && /^[0-9]{4}$/.test(last4) ? last4 : null,
    expMonth: whole(card.exp_month) ?? null,
    expYear: whole(card.exp_year) ?? null,
  };
}

/** Square keys are at most 45 characters: a longer one is hashed to a stable shorter one. */
function squareKey(key: string): string {
  return key.length <= MAX_IDEMPOTENCY
    ? key
    : createHmac('sha256', 'square-idempotency').update(key).digest('base64url').slice(0, 43);
}

/**
 * {@link PaymentGateway} on Square: customers, cards on file from the Web Payments SDK's token,
 * payments with a card on file, refunds, and payment links for a one-off payment. Cards only:
 * Square has no Australian bank debit. Square keeps no metadata on a payment, so Drive's charge
 * id rides in `reference_id` and comes back in the webhook.
 */
export class SquarePaymentGateway implements PaymentGateway {
  readonly id = 'square' as const;
  readonly enabled = true;
  readonly methodKinds: readonly MethodKind[] = ['card'];
  readonly #api: string;

  constructor(
    private readonly config: SquareConfig,
    private readonly transport: HttpTransport = fetchTransport,
  ) {
    this.#api = HOSTS[config.environment];
  }

  async createCustomer(request: {
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }) {
    const reference = request.metadata.merchantId ?? request.metadata.accountId;
    const answer = await this.send('POST', '/customers', {
      idempotency_key: squareKey(request.idempotencyKey),
      ...(reference === undefined ? {} : { reference_id: reference.slice(0, 40) }),
    });
    if (!answer.ok) return answer;
    const id = ref(objectOf(answer.value.customer)?.id);
    return id === undefined ? err(MALFORMED) : ok({ customerRef: id });
  }

  startMethodSetup(request: { readonly kinds: readonly MethodKind[] }) {
    if (!request.kinds.includes('card')) {
      return Promise.resolve(err({ code: 'square.no-method-kind', transient: false }));
    }
    return Promise.resolve(
      ok({
        kind: 'card-form' as const,
        applicationId: this.config.applicationId,
        locationId: this.config.locationId,
        environment: this.config.environment,
      }),
    );
  }

  async attachMethod(request: {
    readonly customerRef: string;
    readonly sourceToken: string;
    readonly idempotencyKey: string;
  }) {
    if (!/^[A-Za-z0-9:_-]{8,512}$/.test(request.sourceToken)) {
      return err({ code: 'square.bad-card-token', transient: false });
    }
    const answer = await this.send('POST', '/cards', {
      idempotency_key: squareKey(request.idempotencyKey),
      source_id: request.sourceToken,
      card: { customer_id: request.customerRef },
    });
    if (!answer.ok) return answer;
    const card = cardOf(answer.value.card);
    return card === undefined ? err(MALFORMED) : ok(card);
  }

  async listMethods(customerRef: string): Promise<Result<readonly SavedMethod[], GatewayRefusal>> {
    const query = new URLSearchParams({ customer_id: customerRef });
    const answer = await this.send('GET', `/cards?${query.toString()}`);
    if (!answer.ok) return answer;
    const cards = answer.value.cards ?? [];
    if (!Array.isArray(cards)) return err(MALFORMED);
    return ok(cards.map(cardOf).filter((card): card is SavedMethod => card !== undefined));
  }

  async detachMethod(request: { readonly methodRef: string }) {
    const answer = await this.send(
      'POST',
      `/cards/${encodeURIComponent(request.methodRef)}/disable`,
      {},
    );
    if (answer.ok || answer.error.code === 'square.not_found') return ok(undefined);
    return answer;
  }

  async charge(request: Parameters<PaymentGateway['charge']>[0]) {
    if (
      request.methodKind !== 'card' ||
      UNSUPPORTED_CURRENCIES.has(request.amount.currency) ||
      request.amount.amount <= 0n ||
      request.amount.amount > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      return err({ code: 'square.unsupported-amount', transient: false });
    }
    const answer = await this.call('POST', '/payments', {
      idempotency_key: squareKey(request.idempotencyKey),
      source_id: request.methodRef,
      customer_id: request.customerRef,
      location_id: this.config.locationId,
      amount_money: { amount: Number(request.amount.amount), currency: request.amount.currency },
      autocomplete: true,
      reference_id: `${request.chargeId}:${request.attempt}`,
      note: request.description.slice(0, 500),
    });
    if (!answer.ok) {
      // A decline answers 4xx with the failed payment: a failed charge, not a lost answer.
      const payment = objectOf(answer.error.body?.payment);
      const outcome = payment === undefined ? undefined : paymentOutcome(payment);
      if (outcome !== undefined && outcome.status === 'failed') {
        return ok({ ...outcome, failureCode: answer.error.refusal.code });
      }
      return err(answer.error.refusal);
    }
    const outcome = paymentOutcome(objectOf(answer.value.payment) ?? {});
    return outcome === undefined ? err(MALFORMED) : ok(outcome);
  }

  async chargeStatus(chargeRef: string) {
    const answer = await this.send('GET', `/payments/${encodeURIComponent(chargeRef)}`);
    if (!answer.ok) return answer;
    const outcome = paymentOutcome(objectOf(answer.value.payment) ?? {});
    return outcome === undefined ? err(MALFORMED) : ok(outcome);
  }

  async refund(request: Parameters<PaymentGateway['refund']>[0]) {
    if (request.amount.amount <= 0n || request.amount.amount > BigInt(Number.MAX_SAFE_INTEGER)) {
      return err({ code: 'square.unsupported-amount', transient: false });
    }
    const answer = await this.send('POST', '/refunds', {
      idempotency_key: squareKey(request.idempotencyKey),
      payment_id: request.chargeRef,
      amount_money: { amount: Number(request.amount.amount), currency: request.amount.currency },
    });
    if (!answer.ok) return answer;
    const refund = objectOf(answer.value.refund);
    const id = ref(refund?.id);
    const status = text(refund?.status);
    if (id === undefined || status === undefined) return err(MALFORMED);
    return ok({
      refundRef: id,
      status:
        status === 'COMPLETED'
          ? ('succeeded' as const)
          : status === 'REJECTED' || status === 'FAILED'
            ? ('failed' as const)
            : ('pending' as const),
    });
  }

  async startPayment(request: Parameters<PaymentGateway['startPayment']>[0]) {
    if (
      UNSUPPORTED_CURRENCIES.has(request.amount.currency) ||
      request.amount.amount <= 0n ||
      request.amount.amount > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      return err({ code: 'square.unsupported-amount', transient: false });
    }
    const answer = await this.send('POST', '/online-checkout/payment-links', {
      idempotency_key: squareKey(request.idempotencyKey),
      quick_pay: {
        name: request.description.slice(0, 255),
        price_money: { amount: Number(request.amount.amount), currency: request.amount.currency },
        location_id: this.config.locationId,
      },
      checkout_options: { redirect_url: request.returnUrl },
    });
    if (!answer.ok) return answer;
    const link = objectOf(answer.value.payment_link);
    const order = ref(link?.order_id);
    const url = text(link?.url);
    if (order === undefined || url === undefined || !url.startsWith('https://'))
      return err(MALFORMED);
    return ok({ paymentRef: order, url });
  }

  /**
   * Square signs `notification URL + raw body` with HMAC-SHA-256 under the subscription's
   * signature key, base64, in `x-square-hmacsha256-signature`. Square sends no timestamp: a
   * replay is caught by the handled-event log.
   */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
    now: Temporal.Instant,
  ): Result<PaymentEvent, WebhookRefusal> {
    void now;
    const header = headers['x-square-hmacsha256-signature'];
    if (header === undefined || !/^[A-Za-z0-9+/]{43}=$/.test(header))
      return err('signature-invalid');
    const expected = createHmac('sha256', this.config.webhookSignatureKey.reveal())
      .update(Buffer.concat([Buffer.from(this.config.webhookUrl, 'utf8'), rawBody]))
      .digest();
    const given = Buffer.from(header, 'base64');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return err('signature-invalid');
    }
    return squareEvent(rawBody);
  }

  private async send(
    method: 'POST' | 'GET',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<Result<Record<string, unknown>, GatewayRefusal>> {
    const answer = await this.call(method, path, body);
    return answer.ok ? answer : err(answer.error.refusal);
  }

  private async call(
    method: 'POST' | 'GET',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<
    Result<
      Record<string, unknown>,
      { readonly refusal: GatewayRefusal; readonly body?: Record<string, unknown> }
    >
  > {
    let response: HttpResponse;
    try {
      response = await this.transport({
        method,
        url: `${this.#api}${path}`,
        headers: {
          authorization: `Bearer ${this.config.accessToken.reveal()}`,
          'square-version': SQUARE_API_VERSION,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return err({ refusal: { code: 'square.unreachable', transient: true } });
    }
    if (response.status < 200 || response.status >= 300) {
      const parsed = jsonObject(response.body);
      return err({
        refusal: refusalOf(response),
        ...(parsed === undefined ? {} : { body: parsed }),
      });
    }
    const answer = jsonObject(response.body);
    return answer === undefined ? err({ refusal: MALFORMED }) : ok(answer);
  }
}

/** Reads a verified Square event body. */
export function squareEvent(rawBody: Buffer): Result<PaymentEvent, WebhookRefusal> {
  const event = jsonObject(rawBody.toString('utf8'));
  const id = text(event?.event_id);
  const type = text(event?.type);
  const object = objectOf(objectOf(event?.data)?.object);
  if (
    event === undefined ||
    id === undefined ||
    !/^[A-Za-z0-9-]{8,64}$/.test(id) ||
    type === undefined ||
    !/^[a-z_]+(\.[a-z_]+)+$/.test(type) ||
    type.length > 64 ||
    object === undefined
  ) {
    return err('payload-invalid');
  }
  const base = { id, type };
  if (type === 'payment.updated' || type === 'payment.created') {
    const payment = objectOf(object.payment);
    const outcome = payment === undefined ? undefined : paymentOutcome(payment);
    if (payment === undefined || outcome === undefined || outcome.chargeRef === null) {
      return err('payload-invalid');
    }
    const reference = text(payment.reference_id);
    const [head, tail] = reference?.split(':') ?? [];
    const chargeId = head !== undefined && UUID.test(head) ? head : undefined;
    const attempt =
      chargeId !== undefined && tail !== undefined && /^[1-9][0-9]?$/.test(tail)
        ? Number(tail)
        : undefined;
    const ids = {
      ...(chargeId === undefined ? {} : { chargeId }),
      ...(attempt === undefined ? {} : { attempt }),
    };
    const order = ref(payment.order_id);
    if (outcome.status === 'succeeded') {
      // A payment link's payment has no reference: it is a one-off payment, known by its order.
      if (chargeId === undefined && order !== undefined) {
        return ok({ ...base, kind: 'payment-completed', paymentRef: order, metadata: {} });
      }
      return ok({ ...base, kind: 'charge-succeeded', chargeRef: outcome.chargeRef, ...ids });
    }
    if (outcome.status === 'failed') {
      return ok({
        ...base,
        kind: 'charge-failed',
        chargeRef: outcome.chargeRef,
        ...ids,
        failureCode: outcome.failureCode ?? 'square.failed',
      });
    }
    return ok({ ...base, kind: 'ignored' });
  }
  if (type === 'refund.updated' || type === 'refund.created') {
    const refund = ref(objectOf(object.refund)?.id);
    const status = text(objectOf(object.refund)?.status);
    if (refund === undefined || status === undefined) return err('payload-invalid');
    if (status === 'COMPLETED')
      return ok({ ...base, kind: 'refund-settled', refundRef: refund, status: 'succeeded' });
    if (status === 'REJECTED' || status === 'FAILED') {
      return ok({ ...base, kind: 'refund-settled', refundRef: refund, status: 'failed' });
    }
    return ok({ ...base, kind: 'ignored' });
  }
  if (
    type === 'card.created' ||
    type === 'card.disabled' ||
    type === 'card.updated' ||
    type === 'card.automatically_updated'
  ) {
    const customer = ref(objectOf(object.card)?.customer_id);
    return customer === undefined
      ? ok({ ...base, kind: 'ignored' })
      : ok({ ...base, kind: 'methods-changed', customerRef: customer });
  }
  return ok({ ...base, kind: 'ignored' });
}

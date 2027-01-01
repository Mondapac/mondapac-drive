import { createHmac } from 'node:crypto';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { ProviderSecret } from '../config/payment-provider';
import type { HttpRequest, HttpResponse, HttpTransport } from './http';
import {
  SIGNATURE_TOLERANCE_SECONDS,
  StripePaymentGateway,
  stripeEvent,
} from './stripe-payment-gateway';

const now = Temporal.Instant.from('2026-11-02T00:00:00Z');
const NOW_SECONDS = now.epochMilliseconds / 1000;
const SECRET_KEY = 'sk_test_0123456789abcdef';
const HOOK = 'whsec_currentsecret0001';
const OLD_HOOK = 'whsec_previoussecret002';
const CHARGE_ID = '0b6f3c1e-9a2d-4c7b-8f10-2d5e6a7b8c9d';

function harness(...answers: (HttpResponse | Error)[]) {
  const requests: HttpRequest[] = [];
  const transport: HttpTransport = (request) => {
    requests.push(request);
    const answer = answers.shift() ?? new Error('no answer prepared');
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const gateway = new StripePaymentGateway(
    new ProviderSecret(SECRET_KEY),
    [new ProviderSecret(HOOK), new ProviderSecret(OLD_HOOK)],
    transport,
  );
  return { gateway, requests };
}

const json = (body: unknown, status = 200): HttpResponse => ({
  status,
  body: JSON.stringify(body),
});
const formOf = (request: HttpRequest | undefined) =>
  Object.fromEntries(new URLSearchParams(request?.body));

const chargeRequest = (currency = 'AUD', amount = 4200n) => ({
  customerRef: 'cus_1',
  methodRef: 'pm_1',
  methodKind: 'card' as const,
  amount: { amount, currency },
  idempotencyKey: 'charge-key:1',
  chargeId: CHARGE_ID,
  attempt: 1,
  description: 'Statement 1',
  metadata: { merchantId: 'm1' },
});

describe('StripePaymentGateway calls', () => {
  it('creates a customer with form encoding, auth and Idempotency-Key', async () => {
    const { gateway, requests } = harness(json({ id: 'cus_123' }));

    const answer = await gateway.createCustomer({
      idempotencyKey: 'account-1',
      metadata: { merchantId: 'm1', accountId: 'a b&c' },
    });

    expect(answer).toEqual({ ok: true, value: { customerRef: 'cus_123' } });
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.stripe.com/v1/customers',
      headers: {
        authorization: `Bearer ${SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': 'account-1',
      },
    });
    expect(formOf(requests[0])).toEqual({
      'metadata[merchantId]': 'm1',
      'metadata[accountId]': 'a b&c',
    });
  });

  it.each([
    ['AUD', 'aud'],
    ['JPY', 'jpy'],
  ])('charges %s off session in minor units and succeeds', async (currency, lower) => {
    const { gateway, requests } = harness(json({ id: 'pi_1', status: 'succeeded' }));

    const answer = await gateway.charge(chargeRequest(currency));

    expect(answer).toEqual({ ok: true, value: { chargeRef: 'pi_1', status: 'succeeded' } });
    expect(requests[0]?.url).toBe('https://api.stripe.com/v1/payment_intents');
    expect(requests[0]?.headers['idempotency-key']).toBe('charge-key:1');
    expect(requests[0]?.headers.authorization).toBe(`Bearer ${SECRET_KEY}`);
    expect(formOf(requests[0])).toEqual({
      amount: '4200',
      currency: lower,
      customer: 'cus_1',
      payment_method: 'pm_1',
      'payment_method_types[0]': 'card',
      off_session: 'true',
      confirm: 'true',
      description: 'Statement 1',
      'metadata[merchantId]': 'm1',
      'metadata[chargeId]': CHARGE_ID,
      'metadata[attempt]': '1',
    });
  });

  it('reports a processing bank debit', async () => {
    const { gateway, requests } = harness(json({ id: 'pi_2', status: 'processing' }));

    const answer = await gateway.charge({ ...chargeRequest(), methodKind: 'becs' });

    expect(answer).toEqual({ ok: true, value: { chargeRef: 'pi_2', status: 'processing' } });
    expect(formOf(requests[0])['payment_method_types[0]']).toBe('au_becs_debit');
  });

  it('maps a 402 decline carrying its intent to a failed outcome, not a refusal', async () => {
    const { gateway } = harness(
      json(
        {
          error: {
            type: 'card_error',
            code: 'card_declined',
            decline_code: 'insufficient_funds',
            message: 'secret echo',
            payment_intent: { id: 'pi_3', status: 'requires_payment_method' },
          },
        },
        402,
      ),
    );

    const answer = await gateway.charge(chargeRequest());

    expect(answer).toEqual({
      ok: true,
      value: { chargeRef: 'pi_3', status: 'failed', failureCode: 'stripe.insufficient_funds' },
    });
  });

  it.each([
    ['a 500', json({ error: { type: 'api_error' } }, 500), 'stripe.api_error'],
    ['a 503 with no JSON', { status: 503, body: '<html>' }, 'stripe.unknown'],
    ['a network failure', new Error('ECONNRESET'), 'stripe.unreachable'],
    ['a 200 that is not JSON', { status: 200, body: 'nonsense' }, 'stripe.malformed-answer'],
  ])('answers %s with a transient refusal', async (_name, response, code) => {
    const { gateway } = harness(response);

    const answer = await gateway.charge(chargeRequest());

    expect(answer).toEqual({ ok: false, error: { code, transient: true } });
  });

  it('refuses an amount that is not positive or a currency Stripe counts differently', async () => {
    const { gateway, requests } = harness();

    for (const request of [chargeRequest('AUD', 0n), chargeRequest('HUF')]) {
      expect(await gateway.charge(request)).toEqual({
        ok: false,
        error: { code: 'stripe.unsupported-amount', transient: false },
      });
    }
    expect(requests).toHaveLength(0);
  });

  it.each([
    ['succeeded', 'succeeded'],
    ['pending', 'pending'],
    ['canceled', 'failed'],
  ])('refunds part of a charge (%s)', async (stripeStatus, status) => {
    const { gateway, requests } = harness(json({ id: 're_1', status: stripeStatus }));

    const answer = await gateway.refund({
      chargeRef: 'pi_1',
      amount: { amount: 100n, currency: 'AUD' },
      idempotencyKey: 'refund-1',
      metadata: { chargeId: CHARGE_ID },
    });

    expect(answer).toEqual({ ok: true, value: { refundRef: 're_1', status } });
    expect(requests[0]?.url).toBe('https://api.stripe.com/v1/refunds');
    expect(requests[0]?.headers['idempotency-key']).toBe('refund-1');
    expect(formOf(requests[0])).toEqual({
      payment_intent: 'pi_1',
      amount: '100',
      'metadata[chargeId]': CHARGE_ID,
    });
  });

  it('starts a method setup in Checkout setup mode with card and au_becs_debit', async () => {
    const url = 'https://checkout.stripe.com/c/pay/cs_1';
    const { gateway, requests } = harness(json({ id: 'cs_1', url, expires_at: NOW_SECONDS }));

    const answer = await gateway.startMethodSetup({
      customerRef: 'cus_1',
      kinds: ['card', 'becs'],
      currency: 'AUD',
      returnUrl: 'https://panel.example.test/done',
      cancelUrl: 'https://panel.example.test/cancel',
      metadata: { accountId: 'a1' },
    });

    expect(answer).toEqual({ ok: true, value: { kind: 'redirect', url, expiresAt: now } });
    expect(requests[0]?.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(formOf(requests[0])).toMatchObject({
      mode: 'setup',
      customer: 'cus_1',
      currency: 'aud',
      'payment_method_types[0]': 'card',
      'payment_method_types[1]': 'au_becs_debit',
      success_url: 'https://panel.example.test/done',
      cancel_url: 'https://panel.example.test/cancel',
      'setup_intent_data[metadata][accountId]': 'a1',
    });
  });

  it('refuses a setup page that is not on Stripe Checkout', async () => {
    const { gateway } = harness(json({ url: 'https://evil.example.test/x' }));

    const answer = await gateway.startMethodSetup({
      customerRef: 'cus_1',
      kinds: ['card'],
      currency: 'AUD',
      returnUrl: 'https://a.example.test',
      cancelUrl: 'https://b.example.test',
      metadata: {},
    });

    expect(answer.ok).toBe(false);
  });
});

const sign = (body: string, secret: string, timestamp: number) =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

const eventBody = (type: string, object: Record<string, unknown>, id = 'evt_1') =>
  JSON.stringify({ id, type, data: { object } });

describe('StripePaymentGateway.verifyWebhook', () => {
  const body = eventBody('payment_intent.succeeded', { id: 'pi_1', status: 'succeeded' });
  const verify = (header: string | undefined, raw = body) =>
    harness().gateway.verifyWebhook(Buffer.from(raw), { 'stripe-signature': header }, now);
  const header = (secret: string, timestamp = NOW_SECONDS) =>
    `t=${timestamp},v1=${sign(body, secret, timestamp)}`;
  const invalid = { ok: false, error: 'signature-invalid' };

  it.each([
    ['the current secret', HOOK],
    ['the previous secret while rotating', OLD_HOOK],
  ])('accepts a signature under %s', (_name, secret) => {
    expect(verify(header(secret))).toMatchObject({
      ok: true,
      value: { kind: 'charge-succeeded', chargeRef: 'pi_1' },
    });
  });

  it('accepts one matching v1 among several', () => {
    const value = `t=${NOW_SECONDS},v1=${'0'.repeat(64)},v1=${sign(body, HOOK, NOW_SECONDS)}`;
    expect(verify(value).ok).toBe(true);
  });

  it('refuses a wrong secret, a changed body, and a missing or malformed header', () => {
    expect(verify(header('whsec_somebodyelse000'))).toEqual(invalid);
    expect(verify(header(HOOK), `${body} `)).toEqual(invalid);
    expect(verify(undefined)).toEqual(invalid);
    expect(verify(`t=${NOW_SECONDS}`)).toEqual(invalid);
    expect(verify(`v1=${sign(body, HOOK, NOW_SECONDS)}`)).toEqual(invalid);
  });

  it.each([-1, 1])('allows %s x 300 s of clock difference and no more', (side) => {
    const edge = NOW_SECONDS + side * SIGNATURE_TOLERANCE_SECONDS;
    expect(verify(header(HOOK, edge)).ok).toBe(true);
    expect(verify(header(HOOK, edge + side))).toEqual(invalid);
  });
});

describe('stripeEvent', () => {
  const read = (type: string, object: Record<string, unknown>) =>
    stripeEvent(Buffer.from(eventBody(type, object)));
  const value = (type: string, object: Record<string, unknown>) => {
    const result = read(type, object);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  it('reads payment_intent.succeeded with the Drive charge id', () => {
    expect(
      value('payment_intent.succeeded', {
        id: 'pi_1',
        status: 'succeeded',
        metadata: { chargeId: CHARGE_ID },
      }),
    ).toEqual({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
      kind: 'charge-succeeded',
      chargeRef: 'pi_1',
      chargeId: CHARGE_ID,
    });
  });

  it('reads payment_intent.payment_failed with the decline code', () => {
    expect(
      value('payment_intent.payment_failed', {
        id: 'pi_1',
        status: 'requires_payment_method',
        last_payment_error: { code: 'account_closed' },
        metadata: { chargeId: 'not-a-uuid' },
      }),
    ).toEqual({
      id: 'evt_1',
      type: 'payment_intent.payment_failed',
      kind: 'charge-failed',
      chargeRef: 'pi_1',
      failureCode: 'stripe.account_closed',
    });
  });

  it.each([
    ['succeeded', { kind: 'refund-settled', refundRef: 're_1', status: 'succeeded' }],
    ['failed', { kind: 'refund-settled', refundRef: 're_1', status: 'failed' }],
    ['canceled', { kind: 'refund-settled', refundRef: 're_1', status: 'failed' }],
    ['pending', { kind: 'ignored' }],
  ])('reads refund.updated %s', (status, expected) => {
    expect(value('refund.updated', { id: 're_1', status })).toMatchObject(expected);
  });

  it('reads a completed setup session as changed methods', () => {
    expect(value('checkout.session.completed', { mode: 'setup', customer: 'cus_1' })).toMatchObject(
      { kind: 'methods-changed', customerRef: 'cus_1' },
    );
  });

  it('reads a paid payment session with its safe metadata only', () => {
    const event = value('checkout.session.completed', {
      id: 'cs_1',
      mode: 'payment',
      payment_status: 'paid',
      metadata: { tipId: 't-1', note: 'free text with spaces' },
    });
    expect(event).toEqual({
      id: 'evt_1',
      type: 'checkout.session.completed',
      kind: 'payment-completed',
      paymentRef: 'cs_1',
      metadata: { tipId: 't-1' },
    });
  });

  it('ignores an unpaid payment session', () => {
    expect(
      value('checkout.session.completed', {
        id: 'cs_1',
        mode: 'payment',
        payment_status: 'unpaid',
      }),
    ).toMatchObject({ kind: 'ignored' });
  });

  it('reads payment_method.attached, and ignores one without a customer', () => {
    expect(value('payment_method.attached', { id: 'pm_1', customer: 'cus_1' })).toMatchObject({
      kind: 'methods-changed',
      customerRef: 'cus_1',
    });
    expect(value('payment_method.detached', { id: 'pm_1', customer: null })).toMatchObject({
      kind: 'ignored',
    });
  });

  it('ignores an unknown type', () => {
    expect(value('invoice.created', { id: 'in_1' })).toEqual({
      id: 'evt_1',
      type: 'invoice.created',
      kind: 'ignored',
    });
  });

  it('refuses a body that is not a Stripe event', () => {
    const invalid = { ok: false, error: 'payload-invalid' };
    expect(stripeEvent(Buffer.from('not json'))).toEqual(invalid);
    expect(stripeEvent(Buffer.from(eventBody('refund.updated', {}, 'x_1')))).toEqual(invalid);
    expect(read('payment_intent.succeeded', { status: 'succeeded' })).toEqual(invalid);
  });
});

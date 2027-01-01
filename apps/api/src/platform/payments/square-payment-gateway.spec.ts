import { createHmac } from 'node:crypto';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { SquareConfig } from '../config/payment-gateways';
import { ProviderSecret } from '../config/payment-provider';
import type { HttpRequest, HttpResponse, HttpTransport } from './http';
import { SQUARE_API_VERSION, SquarePaymentGateway, squareEvent } from './square-payment-gateway';

const now = Temporal.Instant.from('2026-11-02T00:00:00Z');
const CHARGE_ID = '0b6f3c1e-9a2d-4c7b-8f10-2d5e6a7b8c9d';
const SIGNATURE_KEY = 'square-signature-key';
const config: SquareConfig = {
  environment: 'sandbox',
  accessToken: new ProviderSecret('EAAA-sandbox-token-0000000000'),
  locationId: 'LOC1234',
  applicationId: 'sandbox-sq0idb-abcdefghij',
  webhookSignatureKey: new ProviderSecret(SIGNATURE_KEY),
  webhookUrl: 'https://api.example.test/payments/ZZ/webhooks/square',
};

function harness(...answers: (HttpResponse | Error)[]) {
  const requests: HttpRequest[] = [];
  const transport: HttpTransport = (request) => {
    requests.push(request);
    const answer = answers.shift() ?? new Error('no answer prepared');
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return { gateway: new SquarePaymentGateway(config, transport), requests };
}

const json = (body: unknown, status = 200): HttpResponse => ({
  status,
  body: JSON.stringify(body),
});
const bodyOf = (request: HttpRequest | undefined) =>
  JSON.parse(request?.body ?? '{}') as Record<string, unknown>;

const chargeRequest = (currency: string, idempotencyKey = 'short-key') => ({
  customerRef: 'CUST1',
  methodRef: 'ccof:card1',
  methodKind: 'card' as const,
  amount: { amount: 4200n, currency },
  idempotencyKey,
  chargeId: CHARGE_ID,
  attempt: 1,
  description: 'Statement 1',
  metadata: {},
});

describe('SquarePaymentGateway calls', () => {
  it.each(['AUD', 'JPY'])('charges %s with Square-Version and reference_id', async (currency) => {
    const { gateway, requests } = harness(json({ payment: { id: 'pay_1', status: 'COMPLETED' } }));

    const answer = await gateway.charge(chargeRequest(currency));

    expect(answer).toEqual({ ok: true, value: { chargeRef: 'pay_1', status: 'succeeded' } });
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://connect.squareupsandbox.com/v2/payments',
      headers: {
        authorization: 'Bearer EAAA-sandbox-token-0000000000',
        'square-version': SQUARE_API_VERSION,
        'content-type': 'application/json',
      },
    });
    expect(bodyOf(requests[0])).toMatchObject({
      idempotency_key: 'short-key',
      source_id: 'ccof:card1',
      customer_id: 'CUST1',
      location_id: 'LOC1234',
      amount_money: { amount: 4200, currency },
      reference_id: `${CHARGE_ID}:1`,
      autocomplete: true,
    });
  });

  it('hashes a key longer than 45 characters to a stable one', async () => {
    const paid = json({ payment: { id: 'pay_1', status: 'COMPLETED' } });
    const { gateway, requests } = harness(paid, paid, paid, paid);
    const long = `${CHARGE_ID}:${'1'.repeat(20)}`;
    const other = `${CHARGE_ID}:${'2'.repeat(20)}`;

    for (const key of [long, long, other, 'k'.repeat(45)]) {
      await gateway.charge(chargeRequest('AUD', key));
    }

    const keys = requests.map((request) => bodyOf(request).idempotency_key as string);
    expect(keys[0]).not.toBe(long);
    expect(keys[0]!.length).toBeLessThanOrEqual(45);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).toBe('k'.repeat(45));
  });

  it('maps a decline with its payment to a failed outcome', async () => {
    const { gateway } = harness(
      json(
        {
          errors: [{ category: 'PAYMENT_METHOD_ERROR', code: 'CARD_DECLINED', detail: 'echo' }],
          payment: { id: 'pay_2', status: 'FAILED' },
        },
        402,
      ),
    );

    expect(await gateway.charge(chargeRequest('AUD'))).toEqual({
      ok: true,
      value: { chargeRef: 'pay_2', status: 'failed', failureCode: 'square.card_declined' },
    });
  });

  it('maps a decline without a payment to a final refusal, and 5xx or network to transient', async () => {
    const { gateway } = harness(
      json({ errors: [{ code: 'CARD_DECLINED' }] }, 400),
      json({ errors: [{ code: 'INTERNAL_SERVER_ERROR' }] }, 500),
      new Error('timeout'),
    );

    expect(await gateway.charge(chargeRequest('AUD'))).toEqual({
      ok: false,
      error: { code: 'square.card_declined', transient: false },
    });
    expect(await gateway.charge(chargeRequest('AUD'))).toEqual({
      ok: false,
      error: { code: 'square.internal_server_error', transient: true },
    });
    expect(await gateway.charge(chargeRequest('AUD'))).toEqual({
      ok: false,
      error: { code: 'square.unreachable', transient: true },
    });
  });

  it('refuses a bank debit without calling Square', async () => {
    const { gateway, requests } = harness();

    const answer = await gateway.charge({ ...chargeRequest('AUD'), methodKind: 'becs' });

    expect(answer.ok).toBe(false);
    expect(requests).toHaveLength(0);
  });
});

const sign = (body: string, url = config.webhookUrl, key = SIGNATURE_KEY) =>
  createHmac('sha256', key).update(`${url}${body}`).digest('base64');

const eventBody = (type: string, object: Record<string, unknown>) =>
  JSON.stringify({ event_id: 'evt-00000001', type, data: { object } });

describe('SquarePaymentGateway.verifyWebhook', () => {
  const body = eventBody('refund.updated', { refund: { id: 'ref_1', status: 'COMPLETED' } });
  const verify = (signature: string | undefined, raw = body) =>
    harness().gateway.verifyWebhook(
      Buffer.from(raw),
      { 'x-square-hmacsha256-signature': signature },
      now,
    );
  const invalid = { ok: false, error: 'signature-invalid' };

  it('accepts the HMAC of the notification URL and raw body', () => {
    expect(verify(sign(body))).toMatchObject({
      ok: true,
      value: { kind: 'refund-settled', refundRef: 'ref_1', status: 'succeeded' },
    });
  });

  it('refuses another URL, key or body, and a missing or malformed header', () => {
    expect(verify(sign(body, 'https://other.example.test/hook'))).toEqual(invalid);
    expect(verify(sign(body, config.webhookUrl, 'another-key'))).toEqual(invalid);
    expect(verify(sign(body), `${body} `)).toEqual(invalid);
    expect(verify(undefined)).toEqual(invalid);
    expect(verify('abc')).toEqual(invalid);
  });
});

describe('squareEvent', () => {
  const value = (type: string, object: Record<string, unknown>) => {
    const result = squareEvent(Buffer.from(eventBody(type, object)));
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  it('reads a completed charge by its reference_id', () => {
    expect(
      value('payment.updated', {
        payment: { id: 'pay_1', status: 'COMPLETED', reference_id: CHARGE_ID, order_id: 'ord_1' },
      }),
    ).toEqual({
      id: 'evt-00000001',
      type: 'payment.updated',
      kind: 'charge-succeeded',
      chargeRef: 'pay_1',
      chargeId: CHARGE_ID,
    });
  });

  it('reads the try number beside the charge id in reference_id', () => {
    expect(
      value('payment.updated', {
        payment: { id: 'pay_2', status: 'COMPLETED', reference_id: `${CHARGE_ID}:2` },
      }),
    ).toMatchObject({
      kind: 'charge-succeeded',
      chargeRef: 'pay_2',
      chargeId: CHARGE_ID,
      attempt: 2,
    });
  });

  it('reads a completed payment without reference as a one-off payment by its order', () => {
    expect(
      value('payment.updated', {
        payment: { id: 'pay_1', status: 'COMPLETED', order_id: 'ord_1' },
      }),
    ).toMatchObject({ kind: 'payment-completed', paymentRef: 'ord_1' });
  });

  it('reads a failed charge, and ignores one still pending', () => {
    expect(
      value('payment.updated', {
        payment: { id: 'pay_1', status: 'FAILED', reference_id: CHARGE_ID },
      }),
    ).toMatchObject({ kind: 'charge-failed', chargeRef: 'pay_1', failureCode: 'square.failed' });
    expect(value('payment.updated', { payment: { id: 'pay_1', status: 'PENDING' } })).toMatchObject(
      { kind: 'ignored' },
    );
  });

  it.each([
    ['COMPLETED', { kind: 'refund-settled', status: 'succeeded' }],
    ['REJECTED', { kind: 'refund-settled', status: 'failed' }],
    ['FAILED', { kind: 'refund-settled', status: 'failed' }],
    ['PENDING', { kind: 'ignored' }],
  ])('reads refund.updated %s', (status, expected) => {
    expect(value('refund.updated', { refund: { id: 'ref_1', status } })).toMatchObject(expected);
  });

  it.each(['card.created', 'card.updated', 'card.disabled', 'card.automatically_updated'])(
    'reads %s as changed methods',
    (type) => {
      expect(value(type, { card: { id: 'ccof:1', customer_id: 'CUST1' } })).toMatchObject({
        kind: 'methods-changed',
        customerRef: 'CUST1',
      });
    },
  );

  it('ignores an unknown type and refuses a malformed event', () => {
    expect(value('invoice.created', {})).toMatchObject({ kind: 'ignored' });
    expect(squareEvent(Buffer.from('{}'))).toEqual({ ok: false, error: 'payload-invalid' });
  });
});

import { Temporal } from '@mondapac-drive/shared-kernel';
import { ProviderSecret } from '../config/payment-provider';
import { FakePaymentGateway, FAKE_TOKENS, signFakeWebhook } from './fake-payment-gateway';
import { DisabledPaymentGateway, PaymentGateways } from './payment-gateways';

const now = Temporal.Instant.from('2026-11-02T00:00:00Z');

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const chargeRequest = (
  currency: string,
  idempotencyKey: string,
  methodRef = 'fcard_card_ok',
  methodKind: 'card' | 'becs' = 'card',
) => ({
  customerRef: 'fcus_1',
  methodRef,
  methodKind,
  amount: { amount: 500n, currency },
  idempotencyKey,
  chargeId: 'c1',
  attempt: 1,
  description: 'x',
  metadata: {},
});

describe.each(['AUD', 'JPY'])('FakePaymentGateway (%s)', (currency) => {
  it('answers each idempotency key once', async () => {
    const fake = new FakePaymentGateway();

    const first = value(await fake.charge(chargeRequest(currency, 'k1')));
    const again = value(await fake.charge(chargeRequest(currency, 'k1')));
    const other = value(await fake.charge(chargeRequest(currency, 'k2')));

    expect(first.status).toBe('succeeded');
    expect(again).toEqual(first);
    expect(other.chargeRef).not.toBe(first.chargeRef);
    expect(fake.charges.size).toBe(2);
  });

  it('refuses the next call only after failNext', async () => {
    const fake = new FakePaymentGateway();
    fake.failNext({ code: 'fake.down', transient: true });

    expect(await fake.charge(chargeRequest(currency, 'k1'))).toEqual({
      ok: false,
      error: { code: 'fake.down', transient: true },
    });
    expect(fake.charges.size).toBe(0);
    expect(value(await fake.charge(chargeRequest(currency, 'k1'))).status).toBe('succeeded');
  });

  it.each([
    [FAKE_TOKENS.declined, 'fake.card_declined'],
    [FAKE_TOKENS.authentication, 'fake.authentication_required'],
  ])('fails a charge of the method saved from %s', async (token, failureCode) => {
    const fake = new FakePaymentGateway();
    const { customerRef } = value(await fake.createCustomer({ idempotencyKey: 'c' }));
    const method = value(
      await fake.attachMethod({ customerRef, sourceToken: token, idempotencyKey: 'm' }),
    );

    const outcome = value(await fake.charge(chargeRequest(currency, 'k', method.ref)));

    expect(outcome).toMatchObject({ status: 'failed', failureCode });
  });

  it('keeps a bank debit processing until it is settled', async () => {
    const fake = new FakePaymentGateway();

    const outcome = value(await fake.charge(chargeRequest(currency, 'k', 'fbecs_becs_ok', 'becs')));
    const ref = outcome.chargeRef!;
    expect(outcome.status).toBe('processing');
    expect(value(await fake.chargeStatus(ref)).status).toBe('processing');

    fake.settle(ref, 'succeeded');

    expect(value(await fake.chargeStatus(ref)).status).toBe('succeeded');
  });
});

describe('FakePaymentGateway webhooks', () => {
  const fake = new FakePaymentGateway();
  const body = JSON.stringify({
    id: 'fevt_1',
    type: 'charge.succeeded',
    kind: 'charge-succeeded',
    chargeRef: 'fpay_000001',
  });
  const verify = (signature: string | undefined, raw = body) =>
    fake.verifyWebhook(Buffer.from(raw), { 'x-fake-signature': signature }, now);

  it('reads a body signed with signFakeWebhook', () => {
    expect(verify(signFakeWebhook(body))).toEqual({
      ok: true,
      value: {
        id: 'fevt_1',
        type: 'charge.succeeded',
        kind: 'charge-succeeded',
        chargeRef: 'fpay_000001',
      },
    });
  });

  it('refuses a bad or missing signature', () => {
    const invalid = { ok: false, error: 'signature-invalid' };
    expect(verify('0'.repeat(64))).toEqual(invalid);
    expect(verify('nonsense')).toEqual(invalid);
    expect(verify(undefined)).toEqual(invalid);
    expect(verify(signFakeWebhook(body), `${body} `)).toEqual(invalid);
  });
});

describe('PaymentGateways', () => {
  const none = { stripe: null, square: null, fake: false };

  it('answers an unconfigured gateway that refuses with provider.not-configured', async () => {
    const gateway = PaymentGateways.fromConfig(none).get('stripe');

    expect(gateway).toBeInstanceOf(DisabledPaymentGateway);
    expect(gateway).toMatchObject({ id: 'stripe', enabled: false, methodKinds: [] });
    const refused = { ok: false, error: { code: 'provider.not-configured', transient: false } };
    expect(await gateway.createCustomer({ idempotencyKey: 'k', metadata: {} })).toEqual(refused);
    expect(await gateway.charge(chargeRequest('AUD', 'k'))).toEqual(refused);
    expect(gateway.verifyWebhook(Buffer.from('{}'), {}, now)).toEqual({
      ok: false,
      error: 'signature-invalid',
    });
  });

  it('lists only the configured gateways', () => {
    expect(PaymentGateways.fromConfig(none).configured()).toEqual([]);

    const registry = PaymentGateways.fromConfig({
      stripe: {
        secretKey: new ProviderSecret('sk_test_0123456789'),
        webhookSecrets: [new ProviderSecret('whsec_0123456789')],
      },
      square: null,
      fake: true,
    });

    expect(registry.configured()).toEqual(['stripe', 'fake']);
    expect(registry.get('square').enabled).toBe(false);
  });

  it('lets the fake stand in under the id stripe', () => {
    const fake = new FakePaymentGateway('stripe');
    const registry = new PaymentGateways([fake]);

    expect(registry.get('stripe')).toBe(fake);
    expect(registry.configured()).toEqual(['stripe']);
  });
});

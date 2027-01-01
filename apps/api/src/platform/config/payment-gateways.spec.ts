import { parsePaymentGateways } from './payment-gateways';
import { ProviderSecret } from './payment-provider';

const KEY = new ProviderSecret('sk_test_0123456789abcdef');

const square = {
  SQUARE_ENVIRONMENT: 'sandbox',
  SQUARE_ACCESS_TOKEN: 'EAAA-sandbox-token-0000000000',
  SQUARE_LOCATION_ID: 'LOC1234',
  SQUARE_APPLICATION_ID: 'sandbox-sq0idb-abcdefghij',
  SQUARE_WEBHOOK_SIGNATURE_KEY: 'square-signature-key',
  SQUARE_WEBHOOK_URL: 'https://api.example.test/payments/AU/webhooks/square',
};
const production = { ...square, SQUARE_ENVIRONMENT: 'production' };

const parse = (env: Record<string, string | undefined>, nodeEnv?: string) =>
  parsePaymentGateways(env, KEY, nodeEnv);

describe('parsePaymentGateways', () => {
  it('turns everything off when nothing is set', () => {
    expect(parse({})).toEqual({ config: { stripe: null, square: null, fake: false }, issues: [] });
  });

  describe('Square', () => {
    it('accepts a sandbox outside production, keeping secrets hidden', () => {
      const { config, issues } = parse(square, 'development');

      expect(issues).toEqual([]);
      expect(config.square).toMatchObject({ environment: 'sandbox', locationId: 'LOC1234' });
      expect(config.square?.accessToken.reveal()).toBe(square.SQUARE_ACCESS_TOKEN);
      expect(JSON.stringify(config)).not.toContain(square.SQUARE_ACCESS_TOKEN);
    });

    it('accepts production only when NODE_ENV is production', () => {
      expect(parse(production, 'production')).toMatchObject({
        config: { square: { environment: 'production' } },
        issues: [],
      });
      for (const nodeEnv of [undefined, 'development', 'test']) {
        const { config, issues } = parse(production, nodeEnv);
        expect(config.square).toBeNull();
        expect(issues).toEqual([expect.stringMatching(/^SQUARE_ENVIRONMENT:/)]);
      }
    });

    it('refuses a sandbox in production', () => {
      const { config, issues } = parse(square, 'production');

      expect(config.square).toBeNull();
      expect(issues).toEqual([expect.stringMatching(/^SQUARE_ENVIRONMENT:/)]);
    });

    it.each([
      ['SQUARE_APPLICATION_ID', 'not-an-application-id'],
      ['SQUARE_WEBHOOK_URL', 'http://api.example.test/hook'],
      ['SQUARE_WEBHOOK_URL', 'https://user:pass@api.example.test/hook'],
      ['SQUARE_ENVIRONMENT', 'staging'],
      ['SQUARE_LOCATION_ID', ''],
    ])('reports a bad %s without echoing it (%s)', (name, bad) => {
      const { config, issues } = parse({ ...square, [name]: bad });

      expect(config.square).toBeNull();
      expect(issues).toEqual([expect.stringMatching(new RegExp(`^${name}:`))]);
      if (bad !== '') expect(issues.join()).not.toContain(bad);
    });
  });

  describe('Stripe webhook secrets', () => {
    it('parses a comma separated list, trimmed', () => {
      const { config, issues } = parse({
        PAYMENTS_STRIPE_WEBHOOK_SECRETS: ' whsec_aaaaaaaaaaaa , whsec_bbbbbbbbbbbb,',
      });

      expect(issues).toEqual([]);
      expect(config.stripe?.secretKey).toBe(KEY);
      expect(config.stripe?.webhookSecrets.map((secret) => secret.reveal())).toEqual([
        'whsec_aaaaaaaaaaaa',
        'whsec_bbbbbbbbbbbb',
      ]);
    });

    it.each([
      ['a malformed secret', 'whsec_aaaaaaaaaaaa,nonsense'],
      ['more than four', Array(5).fill('whsec_aaaaaaaaaaaa').join(',')],
    ])('refuses %s', (_name, hooks) => {
      const { config, issues } = parse({ PAYMENTS_STRIPE_WEBHOOK_SECRETS: hooks });

      expect(config.stripe).toBeNull();
      expect(issues).toEqual([expect.stringMatching(/^PAYMENTS_STRIPE_WEBHOOK_SECRETS:/)]);
    });

    it('needs the Stripe secret key', () => {
      const { config, issues } = parsePaymentGateways(
        { PAYMENTS_STRIPE_WEBHOOK_SECRETS: 'whsec_aaaaaaaaaaaa' },
        null,
        undefined,
      );

      expect(config.stripe).toBeNull();
      expect(issues).toEqual([expect.stringContaining('needs STRIPE_SECRET_KEY')]);
    });
  });

  describe('the fake gateway', () => {
    it('is on outside production', () => {
      expect(parse({ PAYMENTS_FAKE_GATEWAY: 'true' }).config.fake).toBe(true);
    });

    it('is refused in production', () => {
      const { config, issues } = parse({ PAYMENTS_FAKE_GATEWAY: 'true' }, 'production');

      expect(config.fake).toBe(false);
      expect(issues).toEqual([expect.stringMatching(/^PAYMENTS_FAKE_GATEWAY:/)]);
    });

    it('accepts only true or false', () => {
      expect(parse({ PAYMENTS_FAKE_GATEWAY: 'yes' }).issues).toHaveLength(1);
    });
  });
});

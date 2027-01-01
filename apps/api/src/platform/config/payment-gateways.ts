import { ProviderSecret } from './payment-provider';

// The payment gateways that charge merchants (package 105): Stripe (cards and BECS Direct Debit),
// Square (cards), and a fake for development and tests. Which of them a Market uses is a panel
// setting (Settings > Payments); this file only says which ones the deployment can reach. Every
// credential is a ProviderSecret: it prints as a marker and only an adapter reads it.

/**
 * Stripe for merchant charges: the same secret key as courier payouts (`STRIPE_SECRET_KEY`, one
 * Stripe account) and the signing secrets of the charges endpoint
 * (`PAYMENTS_STRIPE_WEBHOOK_SECRETS`, `/payments/<MARKET>/webhooks/stripe`).
 */
export interface StripeChargesConfig {
  readonly secretKey: ProviderSecret;
  readonly webhookSecrets: readonly ProviderSecret[];
}

/** Square: `SQUARE_*`. The sandbox unless NODE_ENV is production. */
export interface SquareConfig {
  readonly environment: 'sandbox' | 'production';
  readonly accessToken: ProviderSecret;
  readonly locationId: string;
  /** The Web Payments SDK's application id, handed to the card form (not a secret). */
  readonly applicationId: string;
  readonly webhookSignatureKey: ProviderSecret;
  /** The notification URL as registered at Square: part of what its signature covers. */
  readonly webhookUrl: string;
}

export interface PaymentGatewaysConfig {
  readonly stripe: StripeChargesConfig | null;
  readonly square: SquareConfig | null;
  /** `PAYMENTS_FAKE_GATEWAY=true`: the in-process fake (never in production). */
  readonly fake: boolean;
}

const WEBHOOK_SECRET = /^whsec_[A-Za-z0-9+/=]{10,}$/;
const SQUARE_TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
const SQUARE_LOCATION = /^[A-Za-z0-9]{4,32}$/;
const SQUARE_APPLICATION = /^(sandbox-sq0idb|sq0idp)-[A-Za-z0-9_-]{10,}$/;
const SQUARE_KEY = /^[A-Za-z0-9_+/=-]{10,200}$/;

const blank = (value: string | undefined): string => value?.trim() ?? '';

/**
 * Parses the gateway variables. Issues name the variable, never a value. Stripe's charges need
 * the payouts key (`stripeSecretKey`, already parsed) and their own webhook secrets; Square needs
 * all its variables or none; production refuses the fake and a Square sandbox, and a non
 * production process refuses Square production, so development never moves money.
 */
export function parsePaymentGateways(
  env: Record<string, string | undefined>,
  stripeSecretKey: ProviderSecret | null,
  nodeEnv: string | undefined,
): { readonly config: PaymentGatewaysConfig; readonly issues: readonly string[] } {
  const issues: string[] = [];
  const production = nodeEnv === 'production';

  let stripe: StripeChargesConfig | null = null;
  const hooks = blank(env.PAYMENTS_STRIPE_WEBHOOK_SECRETS)
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
  if (hooks.length > 0) {
    if (hooks.length > 4 || !hooks.every((hook) => WEBHOOK_SECRET.test(hook))) {
      issues.push(
        'PAYMENTS_STRIPE_WEBHOOK_SECRETS: must list one to four Stripe webhook signing secrets',
      );
    } else if (stripeSecretKey === null) {
      issues.push('PAYMENTS_STRIPE_WEBHOOK_SECRETS: needs STRIPE_SECRET_KEY');
    } else {
      stripe = Object.freeze({
        secretKey: stripeSecretKey,
        webhookSecrets: Object.freeze(hooks.map((hook) => new ProviderSecret(hook))),
      });
    }
  }

  let square: SquareConfig | null = null;
  const squareVars = {
    SQUARE_ENVIRONMENT: blank(env.SQUARE_ENVIRONMENT),
    SQUARE_ACCESS_TOKEN: blank(env.SQUARE_ACCESS_TOKEN),
    SQUARE_LOCATION_ID: blank(env.SQUARE_LOCATION_ID),
    SQUARE_APPLICATION_ID: blank(env.SQUARE_APPLICATION_ID),
    SQUARE_WEBHOOK_SIGNATURE_KEY: blank(env.SQUARE_WEBHOOK_SIGNATURE_KEY),
    SQUARE_WEBHOOK_URL: blank(env.SQUARE_WEBHOOK_URL),
  };
  const set = Object.entries(squareVars).filter(([, value]) => value !== '');
  if (set.length > 0) {
    const before = issues.length;
    for (const [name, value] of Object.entries(squareVars)) {
      if (value === '') issues.push(`${name}: must be set with the other SQUARE_* variables`);
    }
    const environment = squareVars.SQUARE_ENVIRONMENT;
    if (environment !== '' && environment !== 'sandbox' && environment !== 'production') {
      issues.push('SQUARE_ENVIRONMENT: must be sandbox or production');
    } else if (environment === 'production' && !production) {
      issues.push('SQUARE_ENVIRONMENT: production is accepted only when NODE_ENV is production');
    } else if (environment === 'sandbox' && production) {
      issues.push('SQUARE_ENVIRONMENT: a production process needs production');
    }
    if (
      squareVars.SQUARE_ACCESS_TOKEN !== '' &&
      !SQUARE_TOKEN.test(squareVars.SQUARE_ACCESS_TOKEN)
    ) {
      issues.push('SQUARE_ACCESS_TOKEN: must be a Square access token');
    }
    if (
      squareVars.SQUARE_LOCATION_ID !== '' &&
      !SQUARE_LOCATION.test(squareVars.SQUARE_LOCATION_ID)
    ) {
      issues.push('SQUARE_LOCATION_ID: must be a Square location id');
    }
    if (
      squareVars.SQUARE_APPLICATION_ID !== '' &&
      !SQUARE_APPLICATION.test(squareVars.SQUARE_APPLICATION_ID)
    ) {
      issues.push('SQUARE_APPLICATION_ID: must be a Square application id');
    }
    if (
      squareVars.SQUARE_WEBHOOK_SIGNATURE_KEY !== '' &&
      !SQUARE_KEY.test(squareVars.SQUARE_WEBHOOK_SIGNATURE_KEY)
    ) {
      issues.push('SQUARE_WEBHOOK_SIGNATURE_KEY: must be a Square signature key');
    }
    if (squareVars.SQUARE_WEBHOOK_URL !== '' && !httpsUrl(squareVars.SQUARE_WEBHOOK_URL)) {
      issues.push('SQUARE_WEBHOOK_URL: must be an https URL');
    }
    if (issues.length === before) {
      square = Object.freeze({
        environment: environment as 'sandbox' | 'production',
        accessToken: new ProviderSecret(squareVars.SQUARE_ACCESS_TOKEN),
        locationId: squareVars.SQUARE_LOCATION_ID,
        applicationId: squareVars.SQUARE_APPLICATION_ID,
        webhookSignatureKey: new ProviderSecret(squareVars.SQUARE_WEBHOOK_SIGNATURE_KEY),
        webhookUrl: squareVars.SQUARE_WEBHOOK_URL,
      });
    }
  }

  const fakeText = blank(env.PAYMENTS_FAKE_GATEWAY);
  if (fakeText !== '' && fakeText !== 'true' && fakeText !== 'false') {
    issues.push('PAYMENTS_FAKE_GATEWAY: must be true or false');
  }
  const fake = fakeText === 'true';
  if (fake && production) {
    issues.push('PAYMENTS_FAKE_GATEWAY: the fake gateway is refused when NODE_ENV is production');
  }

  return {
    config: Object.freeze({ stripe, square, fake: fake && !production }),
    issues,
  };
}

function httpsUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

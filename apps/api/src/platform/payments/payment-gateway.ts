import type { Money, Result, Temporal } from '@mondapac-drive/shared-kernel';

// The payment gateway port (package 105): what Drive asks of a card or bank-debit provider to
// charge a merchant, refund it, keep its saved methods, and take a one-off payment from someone
// without an account (a recipient's tip, package 95). Adapters: Stripe (cards, BECS Direct Debit
// in Australia), Square (cards), a fake for development and tests. Drive never sees a card or a
// bank number: the provider collects them on its own page or card form and Drive keeps its
// references, the brand and the last four digits.

export const GATEWAY_IDS = ['stripe', 'square', 'fake'] as const;
export type GatewayId = (typeof GATEWAY_IDS)[number];

/** A saved way to pay: a card, or an Australian bank account under a BECS Direct Debit mandate. */
export const METHOD_KINDS = ['card', 'becs'] as const;
export type MethodKind = (typeof METHOD_KINDS)[number];

/**
 * A refusal of the provider, as a stable code (`stripe.card_declined`, `square.card_declined`,
 * `provider.not-configured`) and whether a retry with the same idempotency key may succeed.
 * Never the provider's message: it may echo input.
 */
export interface GatewayRefusal {
  readonly code: string;
  readonly transient: boolean;
}

/** A method saved at the provider, as far as Drive may know it. */
export interface SavedMethod {
  /** The provider's id of it (`pm_...`, a Square card id). */
  readonly ref: string;
  readonly kind: MethodKind;
  /** `visa`, `mastercard`, ...; null for a bank account. */
  readonly brand: string | null;
  readonly last4: string | null;
  readonly expMonth: number | null;
  readonly expYear: number | null;
}

/** How a merchant adds a method: the provider's hosted page, or its card form in Drive's page. */
export type MethodSetup =
  | {
      readonly kind: 'redirect';
      readonly url: string;
      readonly expiresAt: Temporal.Instant | null;
    }
  | {
      /** Square's Web Payments SDK: the page tokenises the card and hands the token to Drive. */
      readonly kind: 'card-form';
      readonly applicationId: string;
      readonly locationId: string;
      readonly environment: 'sandbox' | 'production';
    };

/**
 * Where a charge stands at the provider. `processing`: accepted, the money is not there yet (a
 * bank debit takes business days); the webhook settles it.
 */
export type GatewayChargeStatus = 'succeeded' | 'processing' | 'failed';

export interface ChargeOutcome {
  /** The provider's id of the payment; null when it made none. */
  readonly chargeRef: string | null;
  readonly status: GatewayChargeStatus;
  /** Why it failed, as a code (`stripe.card_declined`); absent otherwise. */
  readonly failureCode?: string;
}

export interface RefundOutcome {
  readonly refundRef: string;
  /** `pending`: the provider sends the money back later; the webhook reports the end. */
  readonly status: 'succeeded' | 'pending' | 'failed';
}

/** What a provider's webhook reported, as Drive acts on it. */
export type PaymentEvent = {
  /** The provider's event id: the dedup key of the handled-event log. */
  readonly id: string;
  readonly type: string;
} & (
  | {
      readonly kind: 'charge-succeeded' | 'charge-failed';
      readonly chargeRef: string;
      /** Drive's charge id, when the charge carried it. */
      readonly chargeId?: string;
      /** Drive's try number, when the charge carried it. */
      readonly attempt?: number;
      readonly failureCode?: string;
    }
  | {
      /** A refund Drive asked for reached its end at the provider. */
      readonly kind: 'refund-settled';
      readonly refundRef: string;
      readonly status: 'succeeded' | 'failed';
    }
  | {
      /** The saved methods of a customer changed (added, removed, a mandate set up). */
      readonly kind: 'methods-changed';
      readonly customerRef: string;
    }
  | {
      /** A one-off payment (a tip) was paid. */
      readonly kind: 'payment-completed';
      readonly paymentRef: string;
      readonly metadata: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'ignored' }
);

export type WebhookRefusal = 'signature-invalid' | 'payload-invalid';

/** Text metadata a provider stores beside an object: ids only, never personal data. */
export type GatewayMetadata = Readonly<Record<string, string>>;

export interface PaymentGateway {
  readonly id: GatewayId;
  /** False for a gateway this deployment has no credentials for: every call refuses. */
  readonly enabled: boolean;
  /** The kinds of method the gateway can save and charge. */
  readonly methodKinds: readonly MethodKind[];

  /** A customer at the provider for one merchant. */
  createCustomer(request: {
    readonly idempotencyKey: string;
    readonly metadata: GatewayMetadata;
  }): Promise<Result<{ readonly customerRef: string }, GatewayRefusal>>;

  /** Starts adding a method for the customer. */
  startMethodSetup(request: {
    readonly customerRef: string;
    readonly kinds: readonly MethodKind[];
    readonly currency: string;
    readonly returnUrl: string;
    readonly cancelUrl: string;
    readonly metadata: GatewayMetadata;
  }): Promise<Result<MethodSetup, GatewayRefusal>>;

  /** Saves a method from a token of the provider's card form (Square), or a Stripe `pm_` id. */
  attachMethod(request: {
    readonly customerRef: string;
    readonly sourceToken: string;
    readonly idempotencyKey: string;
  }): Promise<Result<SavedMethod, GatewayRefusal>>;

  /** The customer's saved methods, as the provider holds them now. */
  listMethods(customerRef: string): Promise<Result<readonly SavedMethod[], GatewayRefusal>>;

  /** Removes a saved method; removing one already gone is not a refusal. */
  detachMethod(request: {
    readonly customerRef: string;
    readonly methodRef: string;
  }): Promise<Result<void, GatewayRefusal>>;

  /** Charges a saved method, merchant not present. The idempotency key makes a retry safe. */
  charge(request: {
    readonly customerRef: string;
    readonly methodRef: string;
    readonly methodKind: MethodKind;
    readonly amount: Money;
    readonly idempotencyKey: string;
    /** Drive's charge id: carried by the provider's object and its webhooks. */
    readonly chargeId: string;
    /** Drive's try number (1, 2, ...): carried beside the charge id, so a late report of an
     * earlier try is told apart from the current one. */
    readonly attempt: number;
    readonly description: string;
    readonly metadata: GatewayMetadata;
  }): Promise<Result<ChargeOutcome, GatewayRefusal>>;

  /** A charge's state now, for a charge whose answer was lost or still processing. */
  chargeStatus(chargeRef: string): Promise<Result<ChargeOutcome, GatewayRefusal>>;

  /** Refunds part or all of a charge. */
  refund(request: {
    readonly chargeRef: string;
    readonly amount: Money;
    readonly idempotencyKey: string;
    readonly metadata: GatewayMetadata;
  }): Promise<Result<RefundOutcome, GatewayRefusal>>;

  /** A hosted page where someone without an account pays once (a tip). */
  startPayment(request: {
    readonly amount: Money;
    readonly description: string;
    readonly returnUrl: string;
    readonly cancelUrl: string;
    readonly idempotencyKey: string;
    readonly metadata: GatewayMetadata;
  }): Promise<Result<{ readonly paymentRef: string; readonly url: string }, GatewayRefusal>>;

  /** Checks a webhook's signature over the raw body, then reads it. */
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
    now: Temporal.Instant,
  ): Result<PaymentEvent, WebhookRefusal>;
}

/**
 * Currencies whose amounts Stripe and Square count differently from ISO 4217 minor units.
 * Drive's minor units are ISO's, so a charge in one of them is refused, never sent wrong.
 */
export const UNSUPPORTED_CURRENCIES: ReadonlySet<string> = new Set(['HUF', 'ISK', 'TWD', 'UGX']);

/** Provider ids Drive keeps: letters, digits, `_` and `-`. */
export const PROVIDER_REF = /^[A-Za-z0-9_-]{1,128}$/;

/** Drive's own ids in metadata. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

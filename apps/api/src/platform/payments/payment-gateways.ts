import { err, type Result } from '@mondapac-drive/shared-kernel';
import type { PaymentGatewaysConfig } from '../config/payment-gateways';
import { FakePaymentGateway } from './fake-payment-gateway';
import type { HttpTransport } from './http';
import {
  GATEWAY_IDS,
  type GatewayId,
  type GatewayRefusal,
  type MethodKind,
  type PaymentEvent,
  type PaymentGateway,
  type WebhookRefusal,
} from './payment-gateway';
import { SquarePaymentGateway } from './square-payment-gateway';
import { StripePaymentGateway } from './stripe-payment-gateway';

const NOT_CONFIGURED: GatewayRefusal = Object.freeze({
  code: 'provider.not-configured',
  transient: false,
});

/** A gateway the deployment has no credentials for: every call refuses, nothing is sent. */
export class DisabledPaymentGateway implements PaymentGateway {
  readonly enabled = false;
  readonly methodKinds: readonly MethodKind[] = [];

  constructor(readonly id: GatewayId) {}

  private refuse<T>(): Promise<Result<T, GatewayRefusal>> {
    return Promise.resolve(err(NOT_CONFIGURED));
  }

  createCustomer() {
    return this.refuse<{ readonly customerRef: string }>();
  }
  startMethodSetup() {
    return this.refuse<never>();
  }
  attachMethod() {
    return this.refuse<never>();
  }
  listMethods() {
    return this.refuse<never>();
  }
  detachMethod() {
    return this.refuse<void>();
  }
  charge() {
    return this.refuse<never>();
  }
  chargeStatus() {
    return this.refuse<never>();
  }
  refund() {
    return this.refuse<never>();
  }
  startPayment() {
    return this.refuse<never>();
  }
  verifyWebhook(): Result<PaymentEvent, WebhookRefusal> {
    return err('signature-invalid');
  }
}

/**
 * The payment gateways of this deployment, by id (package 105). A gateway without credentials
 * answers as {@link DisabledPaymentGateway}. Which gateways a Market offers is its `payments`
 * setting; this registry only knows which ones can be reached. Other modules (billing, tips,
 * instant-payout fees) take it through `PAYMENT_GATEWAYS`.
 */
export class PaymentGateways {
  readonly #gateways: ReadonlyMap<GatewayId, PaymentGateway>;

  constructor(gateways: readonly PaymentGateway[]) {
    const byId = new Map<GatewayId, PaymentGateway>();
    for (const id of GATEWAY_IDS) byId.set(id, new DisabledPaymentGateway(id));
    for (const gateway of gateways) byId.set(gateway.id, gateway);
    this.#gateways = byId;
  }

  /** The gateways of a configuration. `transport` replaces `fetch` (tests). */
  static fromConfig(config: PaymentGatewaysConfig, transport?: HttpTransport): PaymentGateways {
    const gateways: PaymentGateway[] = [];
    if (config.stripe !== null) {
      gateways.push(
        new StripePaymentGateway(config.stripe.secretKey, config.stripe.webhookSecrets, transport),
      );
    }
    if (config.square !== null) gateways.push(new SquarePaymentGateway(config.square, transport));
    if (config.fake) gateways.push(new FakePaymentGateway());
    return new PaymentGateways(gateways);
  }

  get(id: GatewayId): PaymentGateway {
    return this.#gateways.get(id) ?? new DisabledPaymentGateway(id);
  }

  /** The ids of the gateways that have credentials here. */
  configured(): readonly GatewayId[] {
    return [...this.#gateways.values()]
      .filter((gateway) => gateway.enabled)
      .map((gateway) => gateway.id);
  }
}

export const PAYMENT_GATEWAYS = Symbol('PaymentGateways');

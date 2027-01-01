// The gateway terms billing's domain speaks of (package 105). The domain is framework- and
// platform-free, so it keeps its own copy; platform/payments' port uses the same shapes.

export const PAYMENT_GATEWAY_IDS = ['stripe', 'square', 'fake'] as const;
export type GatewayId = (typeof PAYMENT_GATEWAY_IDS)[number];

export const PAYMENT_METHOD_KINDS = ['card', 'becs'] as const;
export type MethodKind = (typeof PAYMENT_METHOD_KINDS)[number];

/** A provider's refusal as a code, and whether the same key may be sent again. */
export interface GatewayRefusal {
  readonly code: string;
  readonly transient: boolean;
}

/** A provider's answer to one try. */
export interface ChargeOutcome {
  readonly chargeRef: string | null;
  readonly status: 'succeeded' | 'processing' | 'failed';
  readonly failureCode?: string;
}

import type { MarketId, Temporal } from '@mondapac-drive/shared-kernel';

/**
 * The delivery facts a merchant can subscribe to, named as the delivery module's outbox events
 * without their version suffix. The webhook body carries the same name in `type`.
 */
export const WEBHOOK_EVENT_TYPES = [
  'delivery.booked',
  'delivery.status-changed',
  'delivery.cancelled',
  // The delay watch (handoff 96): the delivery is predicted late, with the new time. Only
  // subscriptions that name it get it.
  'delivery.delayed',
  // Handoff 95: the recipient asked for a new window on the tracking page (reschedule before
  // pickup, redelivery after a failure); the merchant rebooks or declines.
  'delivery.recipient-request',
  // Package 109: a fee line Drive recorded for the delivery (delivery fee, waiting fee,
  // cancellation fee, credit), with the delivery's total after it. Drive computes every cost;
  // the merchant learns each one here. Only subscriptions that name it get it.
  'delivery.fee-line-recorded',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export function isWebhookEventType(value: string): value is WebhookEventType {
  return (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * The recipient SMS of a delivery, in lifecycle order. `arriving` comes from no delivery event:
 * the arriving sweep queues it when the courier nears the drop-off; `delayed` comes from
 * dispatch's delay watch (handoff 96), with the new time.
 */
export const SMS_KINDS = [
  'booked',
  'on_the_way',
  'arriving',
  'delivered',
  'failed',
  'delayed',
] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

/**
 * One change of a delivery, as the notifications module consumes it from the delivery outbox
 * (`delivery.booked`, `delivery.status-changed`, `delivery.cancelled`). It carries no personal
 * data: the recipient's phone number is looked up when an SMS is sent, never stored here.
 */
export interface DeliveryChange {
  /** The outbox event id: the idempotency key of everything this change sends. */
  readonly eventId: string;
  readonly type: WebhookEventType;
  readonly occurredAt: Temporal.Instant;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly externalReference: string;
  /** The delivery's status after the change, as the delivery module names it. */
  readonly status: string;
  readonly previousStatus?: string;
  /** A failure or cancellation reason code, never free text. */
  readonly reason?: string;
  /** A `delivery.delayed` change: when it was due and when it is now expected. */
  readonly delay?: {
    readonly dueAt: Temporal.Instant;
    readonly predictedAt: Temporal.Instant;
    readonly lateMinutes: number;
  };
  /** For `delivery.recipient-request`: the request's id, kind and window (handoff 95). */
  readonly request?: RecipientRequestFacts;
  /** A change to `DELIVERED` (package 109): how it was proved, as the wire names it. */
  readonly proof?: DeliveredProof;
}

/** The proof on a `DELIVERED` body (package 109): never the PIN, photo or its reference. */
export interface DeliveredProof {
  readonly method: 'pin' | 'photo' | null;
  readonly deliveredAt: string;
  readonly attempt: number;
  readonly temperatureCelsius: number | null;
}

/** What a `delivery.recipient-request` webhook says of the request: never the recipient's words. */
export interface RecipientRequestFacts {
  readonly id: string;
  readonly kind: 'reschedule' | 'redelivery';
  readonly windowStart: Temporal.Instant;
  readonly windowEnd: Temporal.Instant;
}

/** The recipient SMS a change sends, if any: booked, picked up, delivered or failed. */
export function smsKindFor(change: DeliveryChange): SmsKind | undefined {
  if (change.type === 'delivery.booked') return 'booked';
  if (change.type === 'delivery.delayed') return 'delayed';
  if (change.type !== 'delivery.status-changed') return undefined;
  switch (change.status) {
    case 'PICKED_UP':
      return 'on_the_way';
    case 'DELIVERED':
      return 'delivered';
    case 'DELIVERY_FAILED':
      return 'failed';
    default:
      return undefined;
  }
}

/** The JSON a merchant's endpoint receives for a change: the same bytes on every attempt. */
export interface WebhookBody {
  readonly id: string;
  readonly type: WebhookEventType;
  readonly occurredAt: string;
  readonly marketId: MarketId;
  readonly data: {
    readonly deliveryId: string;
    readonly externalReference: string;
    readonly status: string;
    readonly previousStatus?: string;
    readonly reason?: string;
    /** A `delivery.delayed` body: the due time, the new expected time and minutes late. */
    readonly dueAt?: string;
    readonly estimatedArrivalAt?: string;
    readonly lateMinutes?: number;
    /** A `delivery.recipient-request` body: the window the recipient asked for. */
    readonly request?: {
      readonly id: string;
      readonly kind: string;
      readonly windowStart: string;
      readonly windowEnd: string;
    };
    /** A change to `DELIVERED` (package 109): how it was proved. */
    readonly proof?: DeliveredProof;
  };
}

export function webhookBody(marketId: MarketId, change: DeliveryChange): WebhookBody {
  return {
    id: change.eventId,
    type: change.type,
    occurredAt: change.occurredAt.toString(),
    marketId,
    data: {
      deliveryId: change.deliveryId,
      externalReference: change.externalReference,
      status: change.status,
      ...(change.previousStatus === undefined ? {} : { previousStatus: change.previousStatus }),
      ...(change.reason === undefined ? {} : { reason: change.reason }),
      ...(change.delay === undefined
        ? {}
        : {
            dueAt: change.delay.dueAt.toString(),
            estimatedArrivalAt: change.delay.predictedAt.toString(),
            lateMinutes: change.delay.lateMinutes,
          }),
      ...(change.request === undefined
        ? {}
        : {
            request: {
              id: change.request.id,
              kind: change.request.kind,
              windowStart: change.request.windowStart.toString(),
              windowEnd: change.request.windowEnd.toString(),
            },
          }),
      ...(change.proof === undefined ? {} : { proof: change.proof }),
    },
  };
}

/** A fee line as the `delivery.fee-line-recorded` body names it (billing's merchant shape). */
export interface FeeLineFacts {
  readonly id: string;
  readonly kind: string;
  readonly amount: string;
  readonly tax: string;
  readonly currency: string;
  readonly occurredAt: string;
  readonly recordedAt: string;
  readonly capped: boolean;
}

/** The delivery's charges after the line: every line summed (credits negative). */
export interface DeliveryTotalFacts {
  readonly amount: string;
  readonly tax: string;
  readonly currency: string;
  readonly lines: number;
}

/** One fee line recorded for a delivery (package 109), as notifications queues it. */
export interface FeeLineChange {
  /** Billing's outbox event id: the idempotency key of the calls. */
  readonly eventId: string;
  readonly occurredAt: Temporal.Instant;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly externalReference: string;
  readonly feeLine: FeeLineFacts;
  readonly deliveryTotal: DeliveryTotalFacts;
}

/** The JSON of `delivery.fee-line-recorded`: the same envelope as the other delivery types. */
export interface FeeLineWebhookBody {
  readonly id: string;
  readonly type: 'delivery.fee-line-recorded';
  readonly occurredAt: string;
  readonly marketId: MarketId;
  readonly data: {
    readonly deliveryId: string;
    readonly externalReference: string;
    readonly feeLine: FeeLineFacts;
    readonly deliveryTotal: DeliveryTotalFacts;
  };
}

export function feeLineWebhookBody(marketId: MarketId, change: FeeLineChange): FeeLineWebhookBody {
  return {
    id: change.eventId,
    type: 'delivery.fee-line-recorded',
    occurredAt: change.occurredAt.toString(),
    marketId,
    data: {
      deliveryId: change.deliveryId,
      externalReference: change.externalReference,
      feeLine: change.feeLine,
      deliveryTotal: change.deliveryTotal,
    },
  };
}

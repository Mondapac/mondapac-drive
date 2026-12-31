import type { MarketId, Temporal } from '@mondapac-drive/shared-kernel';

/**
 * The delivery facts a merchant can subscribe to, named as the delivery module's outbox events
 * without their version suffix. The webhook body carries the same name in `type`.
 */
export const WEBHOOK_EVENT_TYPES = [
  'delivery.booked',
  'delivery.status-changed',
  'delivery.cancelled',
  // Handoff 92: the incidents of the merchant's deliveries (from the incidents module).
  'delivery.incident.opened',
  'delivery.incident.resolved',
  'delivery.incident.closed',
  // The delay watch (handoff 96): the delivery is predicted late, with the new time. Only
  // subscriptions that name it get it.
  'delivery.delayed',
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
  /** For `delivery.incident.*`: the incident's id, type code and outcome code (handoff 92). */
  readonly incident?: IncidentFacts;
}

/** What a `delivery.incident.*` webhook says of the incident: ids and codes, never its text. */
export interface IncidentFacts {
  readonly id: string;
  readonly type: string;
  readonly resolution?: string;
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
    readonly incident?: IncidentFacts;
    /** A `delivery.delayed` body: the due time, the new expected time and minutes late. */
    readonly dueAt?: string;
    readonly estimatedArrivalAt?: string;
    readonly lateMinutes?: number;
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
      ...(change.incident === undefined ? {} : { incident: change.incident }),
      ...(change.delay === undefined
        ? {}
        : {
            dueAt: change.delay.dueAt.toString(),
            estimatedArrivalAt: change.delay.predictedAt.toString(),
            lateMinutes: change.delay.lateMinutes,
          }),
    },
  };
}

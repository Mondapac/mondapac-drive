import {
  err,
  ok,
  type CallContext,
  type Clock,
  type IdGenerator,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { feeLineWebhookBody, type FeeLineChange } from '../../domain/delivery-change';
import { newOutboundMessage } from '../../domain/outbound-message';
import { wants } from '../../domain/webhook-subscription';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { NotificationsFailure } from '../failure';
import type {
  FeeLineNotices,
  OutboundRepository,
  WebhookCall,
  WebhookSubscriptionRepository,
} from '../ports';

/** One `billing.fee-line-recorded.v1` event as the subscriber hands it over. */
export interface FeeLineEventInput {
  readonly delivery: EventDelivery;
  readonly eventId: string;
  readonly occurredAt: Temporal.Instant;
  readonly feeLineId: string;
}

export interface RecordFeeLineDependencies {
  readonly notices: FeeLineNotices;
  readonly subscriptions: WebhookSubscriptionRepository;
  readonly outbound: OutboundRepository;
  readonly unitOfWork: UnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Queues the merchant's `delivery.fee-line-recorded` webhook calls for one recorded fee line
 * (package 109). Rule `system`, from the `notifications.fee-line-recorded` subscription. The line
 * and the delivery's total are read from billing first (its event carries ids and the kind);
 * an unknown line is refused, so the event is retried. One `runOnce` unit writes the inbox row
 * and a call per active subscription that names the type, so a repeated event queues nothing.
 * The dispatch job sends and retries each call like every other webhook.
 */
export class RecordFeeLineNotice extends UseCase<
  FeeLineEventInput,
  { readonly webhookCalls: number; readonly handled: boolean },
  NotificationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.record-fee-line',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordFeeLineDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: FeeLineEventInput,
  ): Promise<
    Result<{ readonly webhookCalls: number; readonly handled: boolean }, NotificationsFailure>
  > {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { notices, subscriptions, outbound, unitOfWork, ids, clock } = this.deps;
    const notice = await notices.noticeOf(context, input.feeLineId);
    if (notice === undefined) {
      return err({ code: 'notifications.fee-line-unknown', message: 'No such fee line' });
    }
    const change: FeeLineChange = {
      eventId: input.eventId,
      occurredAt: input.occurredAt,
      ...notice,
    };
    const body = JSON.stringify(feeLineWebhookBody(market.marketId, change));
    const done = await unitOfWork.runOnce(market, input.delivery, async () => {
      const now = clock.now();
      const targets = (await subscriptions.activeOf(market, change.merchantId)).filter(
        (subscription) => wants(subscription, 'delivery.fee-line-recorded'),
      );
      const calls: WebhookCall[] = targets.map((subscription) => ({
        ...newOutboundMessage(now),
        id: ids.next<'WebhookCall'>(),
        subscriptionId: subscription.id,
        eventId: change.eventId,
        eventType: 'delivery.fee-line-recorded',
        body,
        lastStatusCode: null,
        createdAt: now,
      }));
      return ok(calls.length === 0 ? 0 : await outbound.insertCalls(market, calls));
    });
    if (!done.ok) return done;
    return ok(
      done.value.handled
        ? { handled: true, webhookCalls: done.value.value }
        : { handled: false, webhookCalls: 0 },
    );
  }
}

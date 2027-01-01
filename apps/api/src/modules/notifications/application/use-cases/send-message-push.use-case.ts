import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { messagePush, openShiftPush, routePush } from '../../domain/push-device';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { NotificationsFailure } from '../failure';
import type { CourierSessions, PushDeviceRepository, PushSender } from '../ports';
import { MAX_DEVICES_PER_PUSH } from './send-offer-push.use-case';

/**
 * One message fleet announced (`fleet.courier-messaged.v1`, ids only, never the text), or a route
 * dispatch released to the courier (`dispatch.route-released.v1`, kind `route`, the route id in
 * `messageId`).
 */
export interface MessageSentInput {
  readonly delivery: EventDelivery;
  readonly kind?: 'message' | 'route' | 'open-shift';
  readonly messageId: string;
  /** The courier's identity account id. */
  readonly courierId: string;
}

/** What one message pushed: nothing (no device, seen before) or how many devices. */
export type MessagePushOutcome =
  | { readonly pushed: number; readonly dropped: number }
  | { readonly skipped: 'no-device' | 'handled' };

export interface SendMessagePushDependencies {
  readonly devices: PushDeviceRepository;
  readonly sender: PushSender;
  readonly sessions: CourierSessions;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * Pushes "New message from dispatch" to the courier's live devices, with the message id only: the
 * text stays in fleet and the courier app reads it from there. Same rules as {@link SendOfferPush}
 * (handoff 33): only devices of sessions identity still holds live are pushed to, a device the
 * push service no longer knows is dropped, the push goes out before the inbox unit, and a
 * failure that may pass refuses so the event is retried through the inbox. Rule `system`, from
 * the `notifications.message-push` subscription.
 */
export class SendMessagePush extends UseCase<
  MessageSentInput,
  MessagePushOutcome,
  NotificationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-message-push',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendMessagePushDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MessageSentInput,
  ): Promise<Result<MessagePushOutcome, NotificationsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { devices, sender, unitOfWork, clock } = this.deps;
    const live = await unitOfWork.run(
      market,
      async () =>
        ok(await devices.liveOf(market, input.courierId, clock.now(), MAX_DEVICES_PER_PUSH)),
      { readOnly: true },
    );
    if (!live.ok) return live;
    if (live.value.length === 0) return this.settle(context, input, [], { skipped: 'no-device' });
    const liveSessions = await this.deps.sessions.liveOf(
      context,
      input.courierId,
      live.value.map((device) => device.sessionId),
    );
    if (liveSessions === undefined) {
      return err({
        code: 'push.sessions-unavailable',
        message: 'Identity did not answer; retried',
      });
    }
    const ended = live.value.filter((device) => !liveSessions.has(device.sessionId));
    const targets = live.value.filter((device) => liveSessions.has(device.sessionId));
    const gone: string[] = ended.map((device) => device.id);
    if (targets.length === 0) return this.settle(context, input, gone, { skipped: 'no-device' });
    const tickets = await sender.send(
      targets.map((device) => device.token),
      input.kind === 'route'
        ? routePush(input.messageId)
        : input.kind === 'open-shift'
          ? openShiftPush(input.messageId)
          : messagePush(input.messageId),
    );
    let pushed = 0;
    let retryable = false;
    tickets.forEach((ticket, index) => {
      const device = targets[index];
      if (ticket.ok) pushed += 1;
      else if (ticket.deviceGone && device !== undefined) gone.push(device.id);
      else if (ticket.retryable) retryable = true;
    });
    if (pushed === 0 && retryable) {
      if (gone.length > 0) {
        await unitOfWork.run(market, async () => ok(await devices.removeByIds(market, gone)));
      }
      return err({ code: 'push.unavailable', message: 'The push service failed; retried' });
    }
    return this.settle(context, input, gone, { pushed, dropped: gone.length - ended.length });
  }

  /** Marks the event handled, dropping the devices the push service no longer knows. */
  private async settle(
    context: CallContext,
    input: MessageSentInput,
    gone: readonly string[],
    outcome: MessagePushOutcome,
  ): Promise<Result<MessagePushOutcome, NotificationsFailure>> {
    const { market } = context;
    const { devices, unitOfWork } = this.deps;
    const done = await unitOfWork.runOnce(market, input.delivery, async () =>
      ok(gone.length === 0 ? 0 : await devices.removeByIds(market, gone)),
    );
    if (!done.ok) return done;
    return ok(done.value.handled ? outcome : { skipped: 'handled' });
  }
}

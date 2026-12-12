import {
  err,
  ok,
  type CallContext,
  type Id,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COURIER_MESSAGE, PROFILE_MANAGE } from '../../contracts/permissions';
import { courierMessageSent } from '../../domain/audit-actions';
import {
  MESSAGE_LIST_LIMIT,
  newCourierMessage,
  requireMessageable,
  type CourierMessage,
} from '../../domain/courier-message';
import { courierMessaged } from '../../domain/events';
import { courierAccountOf, isOperator } from '../access';
import { courierNotFound, forbidden, refusingBrokenRules, type FleetFailure } from '../failure';
import type { PlanningDependencies } from '../planning-dependencies';

// Messages to couriers (handoff 66). The text stays in fleet's table: the event and the audit row
// carry the message id only, and notifications pushes "new message" without the text. Messages
// are kept 30 days (the purge job).

type Outcome<T> = Promise<Result<T, FleetFailure>>;

export interface SendCourierMessageInput {
  readonly courierId: Id<'Courier'>;
  readonly text: string;
}

export interface SentMessage {
  readonly messageId: Id<'CourierMessage'>;
  readonly sentAt: Temporal.Instant;
}

/**
 * An operator messages a courier. Saved, announced (`fleet.courier-messaged.v1`, ids only) and
 * audited in one unit. Rule `permissions [fleet.courier.message]`, admins only.
 */
export class SendCourierMessage extends UseCase<
  SendCourierMessageInput,
  SentMessage,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.send-courier-message',
    rule: { kind: 'permissions', allOf: [COURIER_MESSAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendCourierMessageInput,
  ): Outcome<SentMessage> {
    if (!isOperator(context) || context.actor.kind !== 'authenticated') return err(forbidden());
    const sender = context.actor.accountId;
    const { market } = context;
    const { couriers, messages, unitOfWork, outbox, audit, ids, clock } = this.deps;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const courier = await couriers.findById(market, input.courierId);
        if (courier === undefined) return err(courierNotFound());
        requireMessageable(courier);
        const now = clock.now();
        const message = newCourierMessage({
          id: ids.next<'CourierMessage'>(),
          courierId: courier.id,
          text: input.text,
          sentBy: sender,
          sentAt: now,
        });
        await messages.insert(market, message);
        await outbox.append(context, [
          courierMessaged.record({
            aggregateId: message.id,
            aggregateVersion: 1,
            occurredAt: now,
            payload: { messageId: message.id, courierId: courier.actorId as Id },
          }),
        ]);
        await audit.record(
          context,
          courierMessageSent.entry(message.id, { after: { courierId: courier.id } }),
        );
        return ok({ messageId: message.id, sentAt: now });
      }),
    );
  }
}

/**
 * The last messages sent to one courier, newest first. Rule `[fleet.courier.message]`, admins
 * only: message text is free text, so only those who may send it read it (Hassan L2 on 66).
 */
export class ListCourierMessages extends UseCase<
  { readonly courierId: Id<'Courier'> },
  readonly CourierMessage[],
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.list-courier-messages',
    rule: { kind: 'permissions', allOf: [COURIER_MESSAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly courierId: Id<'Courier'> },
  ): Outcome<readonly CourierMessage[]> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, messages, unitOfWork } = this.deps;
    return unitOfWork.run(
      market,
      async () => {
        const courier = await couriers.findById(market, input.courierId);
        if (courier === undefined) return err(courierNotFound());
        return ok(await messages.latestOf(market, courier.id, MESSAGE_LIST_LIMIT));
      },
      { readOnly: true },
    );
  }
}

/**
 * The courier's own messages, newest first; the courier is the session's account, never a path
 * or body field. Rule `permissions [fleet.profile.manage]`, couriers only.
 */
export class ListOwnMessages extends UseCase<
  Record<string, never>,
  readonly CourierMessage[],
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.list-own-messages',
    rule: { kind: 'permissions', allOf: [PROFILE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<readonly CourierMessage[]> {
    const account = courierAccountOf(context);
    if (account === undefined) return err(forbidden());
    const { market } = context;
    const { couriers, messages, unitOfWork } = this.deps;
    return unitOfWork.run(
      market,
      async () => {
        const courier = await couriers.findByActorId(market, account);
        if (courier === undefined || courier.actorId !== account) return err(courierNotFound());
        return ok(await messages.latestOf(market, courier.id, MESSAGE_LIST_LIMIT));
      },
      { readOnly: true },
    );
  }
}

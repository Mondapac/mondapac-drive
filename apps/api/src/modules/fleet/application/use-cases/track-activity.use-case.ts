import {
  err,
  ok,
  Temporal,
  type CallContext,
  type Clock,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  ACTIVITY_RETENTION_DAYS,
  DEMAND_RETENTION_WEEKS,
  applyBooked,
  applyStatus,
  hourStartOf,
  type OfferOutcome,
} from '../../domain/delivery-activity';
import { MESSAGE_RETENTION_DAYS } from '../../domain/courier-message';
import { isSystem } from '../access';
import { forbidden, refusingBrokenRules, type FleetFailure } from '../failure';
import type { ActivityRepository } from '../ports';

// Fleet's performance read model (handoff 66), fed by subscribers to delivery's and dispatch's
// events. Each event is handled once (`runOnce` through fleet.inbox); rule `system`.

export interface ActivityDependencies {
  readonly activity: ActivityRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

type Outcome<T> = Promise<Result<T, FleetFailure>>;

export interface DeliveryBookedInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: Id<'Delivery'>;
  /** The booking's window end, the delivery's promise; null for an ASAP booking. */
  readonly promisedEnd: Temporal.Instant | null;
  readonly occurredAt: Temporal.Instant;
}

/**
 * A booking: counts one more booking in its UTC hour (the expected demand of the shift plan) and
 * records the promised window end of the delivery. Rule `system`.
 */
export class RecordDeliveryBooked extends UseCase<DeliveryBookedInput, boolean, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.record-delivery-booked',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DeliveryBookedInput): Outcome<boolean> {
    if (!isSystem(context)) return err(forbidden());
    const { market } = context;
    const { activity, unitOfWork } = this.deps;
    const handled = await unitOfWork.runOnce(market, input.delivery, () =>
      refusingBrokenRules(async () => {
        await activity.addBooking(
          market,
          Temporal.Instant.fromEpochMilliseconds(hourStartOf(input.occurredAt)),
        );
        const current = await activity.findDelivery(market, input.deliveryId);
        const next = applyBooked(current, input);
        if (next !== undefined && next !== current) {
          await activity.saveDelivery(market, next, current?.revision);
        }
        return ok(true);
      }),
    );
    if (!handled.ok) return handled;
    return ok(handled.value.handled);
  }
}

export interface DeliveryProgressInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: Id<'Delivery'>;
  readonly version: number;
  readonly status: string;
  readonly courierAccountId: string | null;
  readonly occurredAt: Temporal.Instant;
}

/**
 * A delivery status change: who carries it, when they picked up and delivered, and a failed
 * attempt. A reassignment starts the times again for the new courier. An older or repeated
 * version changes nothing. Rule `system`.
 */
export class RecordDeliveryProgress extends UseCase<DeliveryProgressInput, boolean, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.record-delivery-progress',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DeliveryProgressInput): Outcome<boolean> {
    if (!isSystem(context)) return err(forbidden());
    const { market } = context;
    const { activity, unitOfWork } = this.deps;
    const { delivery, ...report } = input;
    const handled = await unitOfWork.runOnce(market, delivery, () =>
      refusingBrokenRules(async () => {
        const current = await activity.findDelivery(market, report.deliveryId);
        const next = applyStatus(current, report);
        if (next !== current) await activity.saveDelivery(market, next, current?.revision);
        return ok(true);
      }),
    );
    if (!handled.ok) return handled;
    return ok(handled.value.handled);
  }
}

export interface OfferEventInput {
  readonly delivery: EventDelivery;
  /** The offer's id (the event's aggregate id). */
  readonly offerId: string;
  /** The courier's identity account id. */
  readonly courierAccountId: string;
  readonly kind: 'sent' | OfferOutcome;
  readonly occurredAt: Temporal.Instant;
}

/**
 * A dispatch offer was sent, accepted, declined, expired or withdrawn. The sent time and the
 * outcome fill their own columns, so the two events may arrive in either order. Rule `system`.
 */
export class RecordOfferEvent extends UseCase<OfferEventInput, boolean, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.record-offer-event',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: OfferEventInput): Outcome<boolean> {
    if (!isSystem(context)) return err(forbidden());
    const { market } = context;
    const { activity, unitOfWork } = this.deps;
    const handled = await unitOfWork.runOnce(market, input.delivery, async () => {
      if (input.kind === 'sent') {
        await activity.recordOfferSent(
          market,
          input.offerId,
          input.courierAccountId,
          input.occurredAt,
        );
      } else {
        await activity.recordOfferOutcome(
          market,
          input.offerId,
          input.courierAccountId,
          input.kind,
          input.occurredAt,
        );
      }
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled);
  }
}

export interface PurgeOutcome {
  readonly activity: number;
  readonly demand: number;
  readonly messages: number;
}

/**
 * The daily retention purge: activity and offer rows older than 90 days, demand rows older than 8
 * weeks and messages older than 30 days. Safe to run twice and at once. Rule `system`: run by
 * the fleet's job only.
 */
export class PurgeFleetActivity extends UseCase<Record<string, never>, PurgeOutcome, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.purge-activity',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ActivityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<PurgeOutcome> {
    if (!isSystem(context)) return err(forbidden());
    const { market } = context;
    const { activity, unitOfWork, clock } = this.deps;
    const now = clock.now();
    return unitOfWork.run(market, async () =>
      ok(
        await activity.purge(market, {
          activity: now.subtract({ hours: ACTIVITY_RETENTION_DAYS * 24 }),
          demand: now.subtract({ hours: DEMAND_RETENTION_WEEKS * 7 * 24 }),
          messages: now.subtract({ hours: MESSAGE_RETENTION_DAYS * 24 }),
        }),
      ),
    );
  }
}

import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSIGNMENT_REPORT } from '../../contracts/permissions';
import { applyDeliveryEvent, GEOFENCE_REASON, type DeliveryState } from '../../domain/delivery';
import type { DeliveryStatus } from '../../domain/delivery-status';
import {
  ACCESS_DENIED,
  courierOf,
  notFound,
  saveChange,
  type DeliveryAccessDependencies,
} from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';

// Automatic arrival (package 94): the geofence records it for a courier, and the courier may
// take it back. Which arrivals happen, and for how long one can be undone, is `places`'.

export type StopKind = 'pickup' | 'dropoff';

export interface AutoArrivalInput {
  readonly deliveryId: Id<'Delivery'>;
  /** The courier's identity account id. */
  readonly courierId: string;
  readonly stop: StopKind;
}

const ARRIVAL = {
  pickup: { type: 'arrived_at_pickup', from: 'ASSIGNED' },
  dropoff: { type: 'arrived_at_dropoff', from: 'PICKED_UP' },
} as const satisfies Record<StopKind, { type: string; from: DeliveryStatus }>;

/**
 * Records the courier's arrival at a stop, marked as automatic (rule `system`). Only for the
 * courier the delivery is assigned to and only from the status before that stop: a manual
 * report made meanwhile wins, and this answers false and writes nothing.
 */
export class RecordAutoArrival extends UseCase<AutoArrivalInput, boolean, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.record-auto-arrival',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AutoArrivalInput,
  ): Promise<Result<boolean, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    const { type, from } = ARRIVAL[input.stop];
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<boolean, DeliveryFailure>> => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (
          delivery === undefined ||
          delivery.courierId !== input.courierId ||
          delivery.status !== from
        ) {
          return ok(false);
        }
        const next = applyDeliveryEvent(
          delivery,
          { type, courierId: input.courierId, reason: GEOFENCE_REASON },
          this.deps.clock.now(),
          settings,
        );
        await saveChange(this.deps, context, delivery, next);
        return ok(true);
      }),
    );
  }
}

export interface UndoAutoArrivalInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly stop: StopKind;
  /** How long after the automatic arrival it may still be taken back. */
  readonly undoSeconds: number;
}

/**
 * The courier takes back an automatic arrival on their own delivery. Rule `permissions
 * [delivery.assignment.report]`; the courier is the actor, never a field. The lifecycle allows
 * it only while the automatic arrival is the last step, and this use case only until its deadline.
 */
export class UndoAutoArrival extends UseCase<UndoAutoArrivalInput, DeliveryState, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.undo-auto-arrival',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_REPORT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UndoAutoArrivalInput,
  ): Promise<Result<DeliveryState, DeliveryFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    return this.deps.unitOfWork.run(market, () =>
      refusingBrokenRules(async (): Promise<Result<DeliveryState, DeliveryFailure>> => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined || delivery.courierId !== courierId) {
          return err(notFound(input.deliveryId));
        }
        const arrived = input.stop === 'pickup' ? 'AT_PICKUP' : 'AT_DROPOFF';
        if (delivery.status !== arrived) {
          return err({
            code: 'delivery.invalid-transition',
            message: 'There is no automatic arrival to undo',
          });
        }
        const now = this.deps.clock.now();
        const entry = delivery.history
          .filter((item) => item.type === ARRIVAL[input.stop].type)
          .at(-1);
        if (
          entry !== undefined &&
          now.epochMilliseconds >= entry.at.epochMilliseconds + input.undoSeconds * 1000
        ) {
          return err({ code: 'delivery.undo-expired', message: 'The time to undo has passed' });
        }
        const next = applyDeliveryEvent(
          delivery,
          { type: 'arrival_undone', courierId },
          now,
          settings,
        );
        await saveChange(this.deps, context, delivery, next);
        return ok(next);
      }),
    );
  }
}

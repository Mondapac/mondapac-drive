import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  nextDeliveryFact,
  withAssignment,
  withExhausted,
  withOfferSent,
  type CancelReason,
} from '../../domain/report-facts';
import { ACCESS_DENIED, type ReportingFailure } from '../failure';
import type { CourierCosts, DeliveryFacts, ReportFactStore } from '../ports';

// Reporting's read model (package 71), fed by subscribers to delivery's, dispatch's events. Each
// event is handled once (`runOnce` through reporting.inbox); rule `system`.

export interface RecordFactsDependencies {
  readonly store: ReportFactStore;
  readonly deliveries: DeliveryFacts;
  readonly costs: CourierCosts;
  readonly unitOfWork: UnitOfWork;
}

type Outcome<T> = Promise<Result<T, ReportingFailure>>;

const isSystem = (context: CallContext) => context.actor.kind === 'system';

export interface DeliveryChangedInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  /** The cancel event's reason; only that event carries one. */
  readonly cancelReason?: CancelReason;
}

/**
 * A delivery was booked, changed status or was cancelled: reads its current facts from delivery
 * (before the unit opens) and stores them unless the stored row is as new. A delivery delivery
 * does not know is skipped. Rule `system`.
 */
export class RecordDeliveryFacts extends UseCase<DeliveryChangedInput, boolean, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-delivery-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DeliveryChangedInput): Outcome<boolean> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { store, deliveries, unitOfWork } = this.deps;
    const read = await deliveries.read(context, input.deliveryId);
    const handled = await unitOfWork.runOnce(market, input.delivery, async () => {
      if (read === undefined) return ok(false);
      const current = await store.findDelivery(market, input.deliveryId);
      const next = nextDeliveryFact(current, {
        ...read,
        cancelReason: input.cancelReason ?? null,
      });
      if (next === undefined) return ok(false);
      await store.saveDelivery(market, next, current?.deliveryVersion);
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled && handled.value.value);
  }
}

export type DispatchChange =
  | { readonly kind: 'offer-sent'; readonly round: number }
  | { readonly kind: 'assigned'; readonly method: 'offer' | 'manual' | 'direct' }
  | { readonly kind: 'exhausted'; readonly rounds: number };

export interface DispatchChangedInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  readonly change: DispatchChange;
}

/** An offer went out, a courier was assigned, or every round went unanswered. Rule `system`. */
export class RecordDispatchFacts extends UseCase<DispatchChangedInput, boolean, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-dispatch-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DispatchChangedInput): Outcome<boolean> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { store, unitOfWork } = this.deps;
    const { deliveryId, change } = input;
    const handled = await unitOfWork.runOnce(market, input.delivery, async () => {
      const current = await store.findDispatch(market, deliveryId);
      const next =
        change.kind === 'offer-sent'
          ? withOfferSent(current, deliveryId, change.round)
          : change.kind === 'assigned'
            ? withAssignment(current, deliveryId, change.method)
            : withExhausted(current, deliveryId, change.rounds);
      await store.saveDispatch(market, next);
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled);
  }
}

export interface DeliveredInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
}

/** Payouts has not recorded the delivery yet: the event is tried again later. */
export const COST_NOT_RECORDED: ReportingFailure = Object.freeze({
  code: 'report.cost-not-recorded',
  message: 'Payouts has not recorded this delivery yet',
});

/**
 * A delivery was delivered: reads its courier pay from payouts (before the unit opens) and keeps
 * it. Payouts records the delivery from the same event, so a read that finds nothing yet is
 * refused and the event is tried again. Rule `system`.
 */
export class RecordCourierCost extends UseCase<DeliveredInput, boolean, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.record-courier-cost',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DeliveredInput): Outcome<boolean> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const cost = await this.deps.costs.read(context, input.deliveryId);
    if (cost === undefined) return err(COST_NOT_RECORDED);
    const handled = await this.deps.unitOfWork.runOnce(market, input.delivery, async () => {
      await this.deps.store.saveCourierCost(market, { deliveryId: input.deliveryId, ...cost });
      return ok(true);
    });
    if (!handled.ok) return handled;
    return ok(handled.value.handled);
  }
}

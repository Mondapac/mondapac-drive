import { Logger } from '@nestjs/common';
import {
  err,
  ok,
  type CallContext,
  type Clock,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isAtLeast } from '../../domain/courier';
import { assignManually, couriersNotToOffer, type DispatchJob } from '../../domain/dispatch-job';
import { canCarry, type DispatchRequirements } from '../../domain/matching';
import { accessDenied, refusingBrokenRules, type DispatchFailure } from '../failure';
import type { CourierAvailability, DispatchJobRepository } from '../ports';

// Multi-seller orders (package 102): the parts of one merchant order go to one courier.

/** A delivery's merchant order as delivery tells it: the Market's mode and the open parts. */
export interface OrderGroupFacts {
  readonly mode: 'off' | 'shadow' | 'on';
  readonly parts: readonly { readonly deliveryId: Id<'Delivery'> }[];
}

/** Delivery's `DeliveryOrderGroupView`, a `system` read. */
export interface OrderGroups {
  groupOf(context: CallContext, deliveryId: Id<'Delivery'>): Promise<OrderGroupFacts>;
}
export const ORDER_GROUPS = Symbol('OrderGroups');

export interface KeepOrderTogetherInput {
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: Id<'Courier'>;
}

export interface KeepOrderTogetherDependencies {
  readonly jobs: DispatchJobRepository;
  readonly groups: OrderGroups;
  /** Fleet: whether the courier is on shift, not suspended, and what the vehicle carries. */
  readonly couriers: CourierAvailability;
  readonly outbox: OutboxWriter;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

const logger = new Logger('dispatch.keep-order-together');

/**
 * A courier has one part of a merchant order: the other parts still offering go to the same
 * courier, so that one trip collects every seller's part and hands the order over at once.
 * Rule `system` (the `delivery.status-changed` subscriber, on `assigned`). With the Market's
 * consolidation `off` nothing happens; `shadow` only logs what it would do; `on` assigns each
 * part that is still offering, not "manual only" and not refused by that courier, in its own
 * unit, with the vehicle of the part the courier took, and only while fleet still finds the
 * courier eligible and the vehicle carries the part with everything already given (temperature,
 * vehicle size, summed weight and volume, service area; Hassan H1). The assignment is `direct`:
 * dispatch's own, which the courier may decline like any direct assignment. A dispatcher's later
 * choice wins as always. Answers how many parts were given (or, in shadow, would have been).
 */
export class KeepOrderTogether extends UseCase<KeepOrderTogetherInput, number, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.keep-order-together',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: KeepOrderTogetherDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KeepOrderTogetherInput,
  ): Promise<Result<number, DispatchFailure>> {
    if (context.actor.kind !== 'system') return err(accessDenied());
    const group = await this.deps.groups.groupOf(context, input.deliveryId);
    if (group.mode === 'off' || group.parts.length < 2) return ok(0);
    const { market } = context;
    const { jobs, outbox, unitOfWork, clock } = this.deps;
    const lead = await unitOfWork.run(
      market,
      async () => ok(await jobs.findByDelivery(market, input.deliveryId)),
      { readOnly: true },
    );
    const assignment = lead.ok ? lead.value?.assignment : undefined;
    // A stale event: the courier no longer has this part.
    if (assignment === undefined || assignment.courierId !== input.courierId) return ok(0);

    const leadJob = lead.ok ? lead.value : undefined;
    if (leadJob === undefined) return ok(0);
    // What the courier carries of this order so far: the lead part and each part given.
    const load = {
      weightGrams: leadJob.requirements.weightGrams,
      volumeLitres: leadJob.requirements.volumeLitres,
    };

    let given = 0;
    for (const part of group.parts) {
      if (part.deliveryId === input.deliveryId) continue;
      const read = await unitOfWork.run(
        market,
        async () => ok(await jobs.findByDelivery(market, part.deliveryId)),
        { readOnly: true },
      );
      const candidate = read.ok ? read.value : undefined;
      if (candidate === undefined) continue;
      const needs = withLoad(candidate, load);
      // Fleet is read before the unit of work opens, as everywhere in dispatch.
      if (!(await this.fits(context, input.courierId, assignment.vehicle, needs))) continue;
      const done = await unitOfWork.run(market, () =>
        refusingBrokenRules(async (): Promise<Result<boolean, DispatchFailure>> => {
          const job = await jobs.findByDelivery(market, part.deliveryId);
          if (
            job === undefined ||
            job.status !== 'OFFERING' ||
            job.manualOnly === true ||
            couriersNotToOffer(job).has(input.courierId)
          ) {
            return ok(false);
          }
          if (group.mode === 'shadow') return ok(true);
          await jobs.lockCouriers(market, [input.courierId]);
          const change = assignManually(
            job,
            input.courierId,
            assignment.vehicle,
            clock.now(),
            'direct',
          );
          await jobs.update(market, change.job);
          await outbox.append(context, change.events);
          return ok(true);
        }),
      );
      if (done.ok && done.value) {
        given += 1;
        load.weightGrams = needs.weightGrams;
        load.volumeLitres = needs.volumeLitres;
      }
    }
    if (given > 0) {
      logger.log({
        msg: group.mode === 'shadow' ? 'dispatch.order-together.shadow' : 'dispatch.order-together',
        marketId: market.marketId,
        deliveryId: input.deliveryId,
        parts: given,
      });
    }
    return ok(given);
  }

  /** Whether fleet finds the courier eligible and their vehicle carries `needs`. */
  private async fits(
    context: CallContext,
    courierId: Id<'Courier'>,
    vehicle: DispatchJob['requirements']['minimumVehicle'],
    needs: DispatchRequirements,
  ): Promise<boolean> {
    if (!isAtLeast(vehicle, needs.minimumVehicle)) return false;
    const found = await this.deps.couriers.findEligibleCouriers(context, needs, {
      includeBusy: true,
    });
    const courier = found.find((item) => item.courierId === courierId);
    return courier !== undefined && canCarry(courier, needs);
  }
}

/** A part's requirements with what the courier already carries of the order added. */
function withLoad(
  job: DispatchJob,
  load: { readonly weightGrams: number; readonly volumeLitres: number },
): DispatchRequirements {
  return {
    ...job.requirements,
    weightGrams: job.requirements.weightGrams + load.weightGrams,
    volumeLitres: job.requirements.volumeLitres + load.volumeLitres,
  };
}

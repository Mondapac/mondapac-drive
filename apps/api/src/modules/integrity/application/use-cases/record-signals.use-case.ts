import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  boostAbuse,
  farDropOff,
  impossibleSpeed,
  noStop,
  repeatedNotDelivered,
  type Finding,
} from '../../domain/signals';
import type { Temporal } from '@mondapac-drive/shared-kernel';
import { isSystem } from '../callers';
import type { IntegrityDependencies } from '../dependencies';
import { ACCESS_DENIED, type IntegrityFailure } from '../failure';
import { raise } from '../raise';

// Integrity's detectors fed by delivery's and dispatch's events (handoff 99). Each event is
// handled once (`runOnce` through integrity.inbox); rule `system`. Reads of other modules (the
// drop-off, the trail) are made before the unit opens.

type Outcome = Promise<Result<number, IntegrityFailure>>;

export interface DeliveredInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  readonly courierId: string;
  readonly deliveredAt: Temporal.Instant;
}

/**
 * A delivery was delivered: checks the courier's trail for an impossible speed, a "delivered"
 * far from the drop-off and a "delivered" without a stop. Answers how many signals it recorded.
 */
export class RecordDelivered extends UseCase<DeliveredInput, number, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.record-delivered',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DeliveredInput): Outcome {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    const watched =
      settings.signals['impossible-speed'].mode !== 'off' ||
      settings.signals['far-drop-off'].mode !== 'off' ||
      settings.signals['no-stop'].mode !== 'off';
    const dropoff = watched ? await deps.dropoffs.dropoff(context, input.deliveryId) : undefined;
    const trail = watched ? await deps.trails.trail(context, input.deliveryId) : [];
    const findings: Finding[] = [];
    const speed = impossibleSpeed(settings, trail, input.deliveryId);
    if (speed) findings.push(speed);
    if (dropoff !== undefined) {
      const far = farDropOff(settings, trail, dropoff.point, input.deliveredAt, input.deliveryId);
      if (far) findings.push(far);
      const moving = noStop(settings, trail, dropoff.point, input.deliveredAt, input.deliveryId);
      if (moving) findings.push(moving);
    }
    return counted(
      await deps.unitOfWork.runOnce(market, input.delivery, async () => {
        const now = deps.clock.now();
        let recorded = 0;
        for (const finding of findings) {
          if ((await raise(deps, market, settings, input.courierId, finding, now)) !== 'none') {
            recorded += 1;
          }
        }
        return ok(recorded);
      }),
    );
  }
}

export interface FailedInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  readonly courierId: string;
}

/**
 * A delivery failed ("not delivered"): remembers the address (as a keyed hash) and raises
 * `repeated-not-delivered` when the Market's count of failures there is reached in its window.
 */
export class RecordFailed extends UseCase<FailedInput, number, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.record-failed',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: FailedInput): Outcome {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    const dropoff = await deps.dropoffs.dropoff(context, input.deliveryId);
    return counted(
      await deps.unitOfWork.runOnce(market, input.delivery, async () => {
        if (dropoff === undefined) return ok(0);
        const now = deps.clock.now();
        const key = deps.keys.address(market.marketId, dropoff.postcode, dropoff.point);
        await deps.store.addObservation(market, {
          kind: 'failed-at-address',
          courierId: input.courierId,
          key,
          deliveryId: input.deliveryId,
          at: now,
        });
        const since = now.subtract({ hours: 24 * settings.notDeliveredWindowDays });
        const failures = await deps.store.countObservations(market, 'failed-at-address', since, {
          key,
        });
        const couriers = await deps.store.distinctCouriers(market, 'failed-at-address', key, since);
        const finding = repeatedNotDelivered(settings, failures, couriers, key, input.deliveryId);
        if (finding === undefined) return ok(0);
        const raised = await raise(deps, market, settings, input.courierId, finding, now);
        return ok(raised === 'none' ? 0 : 1);
      }),
    );
  }
}

export interface DispatchInput {
  readonly delivery: EventDelivery;
  readonly deliveryId: string;
  readonly courierId: string;
  /** `declined`: the courier declined an offer; `assigned`: the job went to the courier. */
  readonly change:
    { readonly kind: 'declined' } | { readonly kind: 'assigned'; readonly boosted: boolean };
}

/**
 * Dispatch's offers and assignments: a declined offer is remembered; a job assigned with a pay
 * boost to a courier who had declined it counts as "boosted after decline", and the Market's
 * count of those in its window raises `boost-abuse`. Declining stays every courier's right: a
 * decline alone is never a signal (handoff 89 rule 5).
 */
export class RecordDispatch extends UseCase<DispatchInput, number, IntegrityFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'integrity.record-dispatch',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IntegrityDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DispatchInput): Outcome {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const deps = this.deps;
    const settings = deps.settings.get(market.marketId);
    return counted(
      await deps.unitOfWork.runOnce(market, input.delivery, async () => {
        const now = deps.clock.now();
        const since = now.subtract({ hours: 24 * settings.boostWindowDays });
        const base = {
          courierId: input.courierId,
          key: null,
          deliveryId: input.deliveryId,
          at: now,
        };
        if (input.change.kind === 'declined') {
          await deps.store.addObservation(market, { kind: 'declined', ...base });
          return ok(0);
        }
        if (!input.change.boosted) return ok(0);
        const declined = await deps.store.countObservations(market, 'declined', since, {
          courierId: input.courierId,
          deliveryId: input.deliveryId,
        });
        if (declined === 0) return ok(0);
        await deps.store.addObservation(market, { kind: 'boosted-after-decline', ...base });
        const count = await deps.store.countObservations(market, 'boosted-after-decline', since, {
          courierId: input.courierId,
        });
        const finding = boostAbuse(settings, count, input.courierId, input.deliveryId);
        if (finding === undefined) return ok(0);
        const raised = await raise(deps, market, settings, input.courierId, finding, now);
        return ok(raised === 'none' ? 0 : 1);
      }),
    );
  }
}

function counted(
  result: Result<
    { readonly handled: true; readonly value: number } | { readonly handled: false },
    IntegrityFailure
  >,
): Result<number, IntegrityFailure> {
  if (!result.ok) return result;
  return ok(result.value.handled ? result.value.value : 0);
}

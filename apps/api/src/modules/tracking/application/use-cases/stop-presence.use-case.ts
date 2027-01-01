import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { GeoPoint } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { LivePosition } from '../../domain/live-position';
import type { TrackedDelivery } from '../../domain/tracked-delivery';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { TrackingFailure } from '../failure';
import type { LivePositionStore, TrackingRepository } from '../ports';

/** The running deliveries read per unit, and the most one call looks at. */
export const PRESENCE_PAGE = 200;
export const PRESENCE_SCAN_LIMIT = 2000;

/** A running delivery, the stop its courier is heading to (or at), and where they are now. */
export interface StopPresence {
  readonly deliveryId: Id<'Delivery'>;
  readonly courierId: string;
  readonly stop: 'pickup' | 'dropoff';
  /** True once the arrival is recorded (AT_PICKUP, AT_DROPOFF). */
  readonly arrived: boolean;
  readonly stopPoint: GeoPoint;
  readonly position: LivePosition;
}

export interface FindStopPresenceDependencies {
  readonly tracking: TrackingRepository;
  readonly positions: LivePositionStore;
  readonly unitOfWork: UnitOfWork;
}

/**
 * Where the couriers of running deliveries are, for the geofence arrival sweep of `places`.
 * Rule `system`: only that server-side job calls it. A courier without a live position is left
 * out. Live positions are personal data: nothing is logged.
 */
export class FindStopPresence extends UseCase<
  Record<string, never>,
  readonly StopPresence[],
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.find-stop-presence',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FindStopPresenceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly StopPresence[], TrackingFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { tracking, positions, unitOfWork } = this.deps;
    const running: TrackedDelivery[] = [];
    let after: Id<'Delivery'> | undefined;
    while (running.length < PRESENCE_SCAN_LIMIT) {
      const page = await unitOfWork.run(
        market,
        async () => ok(await tracking.runningDeliveries(market, after, PRESENCE_PAGE)),
        { readOnly: true },
      );
      if (!page.ok) return page;
      running.push(...page.value);
      const last = page.value.at(-1);
      if (last === undefined || page.value.length < PRESENCE_PAGE) break;
      after = last.deliveryId;
    }
    const couriers = [...new Set(running.flatMap((delivery) => delivery.courierId ?? []))];
    const known = new Map<string, LivePosition | undefined>(
      await Promise.all(
        couriers.map(
          async (courierId) => [courierId, await positions.lastKnown(market, courierId)] as const,
        ),
      ),
    );
    const found: StopPresence[] = [];
    for (const delivery of running) {
      const { courierId, status } = delivery;
      if (courierId === undefined) continue;
      const position = known.get(courierId);
      if (position === undefined) continue;
      const stop = status === 'ASSIGNED' || status === 'AT_PICKUP' ? 'pickup' : 'dropoff';
      found.push({
        deliveryId: delivery.deliveryId,
        courierId,
        stop,
        arrived: status === 'AT_PICKUP' || status === 'AT_DROPOFF',
        stopPoint: stop === 'pickup' ? delivery.pickup : delivery.dropoff,
        position,
      });
    }
    return ok(found);
  }
}

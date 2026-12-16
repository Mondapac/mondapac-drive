import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isArriving } from '../../domain/arriving';
import type { LivePosition } from '../../domain/live-position';
import type { TrackedDelivery } from '../../domain/tracked-delivery';
import { ACCESS_DENIED, isSystem } from '../callers';
import { failure, type TrackingFailure } from '../failure';
import type { LivePositionStore, TrackingRepository } from '../ports';

/** The picked-up deliveries read per unit. */
export const ARRIVING_PAGE = 200;
/** The most picked-up deliveries one call looks at: a bounded batch for a frequent job. */
export const ARRIVING_SCAN_LIMIT = 2000;
/** The widest radius a caller may ask for. */
export const MAX_ARRIVING_RADIUS_METRES = 50_000;

export interface FindArrivingInput {
  /** How near the drop-off (straight line, metres) the courier must be. */
  readonly radiusMetres: number;
}

export interface ArrivingDeliveries {
  /** The deliveries whose courier is arriving, in delivery id order. */
  readonly deliveryIds: readonly Id<'Delivery'>[];
  /** How many picked-up deliveries were looked at. */
  readonly scanned: number;
}

export interface FindArrivingDeliveriesDependencies {
  readonly tracking: TrackingRepository;
  readonly positions: LivePositionStore;
  readonly unitOfWork: UnitOfWork;
}

/**
 * The picked-up deliveries whose courier is now within `radiusMetres` of the drop-off (see
 * {@link isArriving}), for the recipient's "courier arriving" SMS (notifications' arriving
 * sweep). Rule `system`. Reads at most {@link ARRIVING_SCAN_LIMIT} running deliveries, a page
 * per unit, and each courier's live position once, outside any unit; a courier without a fresh
 * position is not arriving. Answers ids only: no position or other personal data leaves.
 */
export class FindArrivingDeliveries extends UseCase<
  FindArrivingInput,
  ArrivingDeliveries,
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.find-arriving-deliveries',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FindArrivingDeliveriesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: FindArrivingInput,
  ): Promise<Result<ArrivingDeliveries, TrackingFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { radiusMetres } = input;
    if (
      !Number.isSafeInteger(radiusMetres) ||
      radiusMetres < 1 ||
      radiusMetres > MAX_ARRIVING_RADIUS_METRES
    ) {
      return err(failure('tracking.radius-invalid', 'The radius is out of range'));
    }
    const { market } = context;
    const { tracking, positions, unitOfWork } = this.deps;
    const running: TrackedDelivery[] = [];
    let after: Id<'Delivery'> | undefined;
    while (running.length < ARRIVING_SCAN_LIMIT) {
      const page = await unitOfWork.run(market, async () =>
        ok(
          await tracking.pickedUpDeliveries(
            market,
            after,
            Math.min(ARRIVING_PAGE, ARRIVING_SCAN_LIMIT - running.length),
          ),
        ),
      );
      if (!page.ok) return page;
      running.push(...page.value);
      const last = page.value.at(-1);
      if (last === undefined || page.value.length < ARRIVING_PAGE) break;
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
    const deliveryIds = running
      .filter((delivery) => isArriving(delivery, known.get(delivery.courierId ?? ''), radiusMetres))
      .map((delivery) => delivery.deliveryId);
    return ok({ deliveryIds, scanned: running.length });
  }
}

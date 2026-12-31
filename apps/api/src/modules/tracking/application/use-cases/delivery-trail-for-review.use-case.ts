import { err, ok, parseId, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { Breadcrumb } from '../../domain/breadcrumb';
import { ACCESS_DENIED, isSystem } from '../callers';
import type { TrackingFailure } from '../failure';
import { MAX_TRAIL_POINTS, type TrackingStoreDependencies } from './delivery-trail.use-case';

/**
 * A delivery's breadcrumb trail for integrity's checks (handoff 99), in process and in the
 * system context only (rule `system`, so no route reaches it): the points of the trail with
 * their accuracy and time. A malformed id or an untracked delivery answers an empty trail.
 */
export class DeliveryTrailForReview extends UseCase<
  { readonly deliveryId: string },
  Breadcrumb[],
  TrackingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tracking.delivery-trail-for-review',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TrackingStoreDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Promise<Result<Breadcrumb[], TrackingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const parsed = parseId<'Delivery'>(input.deliveryId);
    if (!parsed.ok) return Promise.resolve(ok([]));
    const { market } = context;
    const { tracking, unitOfWork } = this.deps;
    return unitOfWork.run(
      market,
      async () => ok(await tracking.trailOf(market, parsed.value, MAX_TRAIL_POINTS)),
      { readOnly: true },
    );
  }
}

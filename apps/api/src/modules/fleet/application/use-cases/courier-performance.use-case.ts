import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COURIER_VIEW } from '../../contracts/permissions';
import {
  performanceOf,
  performanceWindow,
  type CourierPerformance,
  type PerformanceDays,
} from '../../domain/performance';
import { isOperator } from '../access';
import { courierNotFound, forbidden, type FleetFailure } from '../failure';
import type { PlanningDependencies } from '../planning-dependencies';

export interface ViewCourierPerformanceInput {
  readonly courierId: Id<'Courier'>;
  readonly days: PerformanceDays;
}

/**
 * A courier's performance over the last 7 or 30 days, from fleet's read model of delivery and
 * dispatch events (acceptance, on-time, mean pickup and drop times, failed deliveries). The
 * counts and means come from SQL aggregates. Rule `permissions [fleet.courier.view]`, admins only.
 */
export class ViewCourierPerformance extends UseCase<
  ViewCourierPerformanceInput,
  CourierPerformance,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.view-courier-performance',
    rule: { kind: 'permissions', allOf: [COURIER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewCourierPerformanceInput,
  ): Promise<Result<CourierPerformance, FleetFailure>> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, reads, unitOfWork, clock } = this.deps;
    const { days, from, to } = performanceWindow(input.days, clock.now());
    return unitOfWork.run(
      market,
      async () => {
        const courier = await couriers.findById(market, input.courierId);
        if (courier === undefined) return err(courierNotFound());
        return ok(
          performanceOf(days, from, to, await reads.figures(market, courier.actorId, from, to)),
        );
      },
      { readOnly: true },
    );
  }
}

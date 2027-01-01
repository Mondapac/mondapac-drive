import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, GeoPoint, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSIGNMENT_VIEW } from '../../contracts/permissions';
import type { DeliveryState } from '../../domain/delivery';
import type { DeliveryStatus } from '../../domain/delivery-status';
import type { DeliveryAccessDependencies } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DeliveryRef } from './merchant-deliveries.use-case';

// Safety's read of one delivery (package 91), in process only (no route reaches it), for the
// signed-in courier on their own assignment: rule `permissions [delivery.assignment.view]`, and
// a delivery another courier holds (or none) answers undefined, like an unknown one. Safety finds
// with it the stops it watches (long stops, check-ins, reports). No contact name or phone.

const COURIERS_ONLY: DeliveryFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export interface SafetyStop {
  readonly address: string;
  readonly suburb: string | null;
  readonly postcode: string;
  readonly point: GeoPoint;
}

export interface DeliveryForSafety {
  readonly status: DeliveryStatus;
  readonly serviceAreaCode: string;
  readonly pickup: SafetyStop;
  readonly dropoff: SafetyStop;
}

const stopOf = (stop: DeliveryState['pickup']): SafetyStop => ({
  address: stop.address,
  suburb: stop.suburb ?? null,
  postcode: stop.postcode,
  point: stop.point,
});

/** Safety's read of the courier's own delivery (rule `permissions [delivery.assignment.view]`). */
export class DeliverySafetyView extends UseCase<
  DeliveryRef,
  DeliveryForSafety | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-safety',
    rule: { kind: 'permissions', allOf: [ASSIGNMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  /** The courier's own delivery as safety needs it; undefined for any other or none. */
  async forSafety(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForSafety | undefined> {
    const result = await this.execute(context, { deliveryId });
    if (!result.ok) throw new Error(`delivery safety read refused: ${result.error.code}`);
    return result.value;
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForSafety | undefined, DeliveryFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'courier') {
      return err(COURIERS_ONLY);
    }
    const found = await this.deps.unitOfWork.run(
      context.market,
      async () => ok(await this.deps.deliveries.findById(context.market, input.deliveryId)),
      { readOnly: true },
    );
    if (!found.ok || found.value === undefined) return ok(undefined);
    const delivery = found.value;
    if (delivery.courierId !== actor.accountId) return ok(undefined);
    return ok({
      status: delivery.status,
      serviceAreaCode: delivery.serviceAreaCode,
      pickup: stopOf(delivery.pickup),
      dropoff: stopOf(delivery.dropoff),
    });
  }
}

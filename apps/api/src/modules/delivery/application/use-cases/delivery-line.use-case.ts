import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../contracts/permissions';
import { assignedVehicle } from '../../domain/delivery';
import type { VehicleType } from '../../domain/vehicle';
import {
  ACCESS_DENIED,
  isAdmin,
  readDelivery,
  type DeliveryAccessDependencies,
} from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { MapLine, MapLines } from '../ports';
import type { DeliveryRef } from './merchant-deliveries.use-case';

/** The vehicle a delivery's line is drawn for while no courier has it: a road vehicle. */
const UNASSIGNED_VEHICLE: VehicleType = 'car';

export interface DeliveryLineDependencies extends DeliveryAccessDependencies {
  readonly lines: MapLines;
}

/**
 * The line from a delivery's pickup to its drop-off on the detail page's map (package 81): along
 * the roads (self-hosted OSRM) for a car-like vehicle when the Market draws road lines, else
 * straight; `source` says which. The vehicle is the current courier's; a delivery no courier has
 * is drawn as a road vehicle would go. Rule `permissions [delivery.delivery.view]`, admins only.
 */
export class ViewDeliveryLine extends UseCase<DeliveryRef, MapLine, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-delivery-line',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryLineDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<MapLine, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const read = await readDelivery(this.deps, context.market, input.deliveryId, () => true);
    if (!read.ok) return read;
    const delivery = read.value;
    return ok(
      await this.deps.lines.lineThrough(
        context.market,
        [delivery.pickup.point, delivery.dropoff.point],
        assignedVehicle(delivery) ?? UNASSIGNED_VEHICLE,
      ),
    );
  }
}

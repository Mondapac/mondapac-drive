import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { DeliveryDispatchView, DeliveryReferences } from '../../delivery';
import type { DeliveryRoutes } from '../application/ports';
import type { DeliveryRoute } from '../domain/tracked-delivery';
import { VEHICLE_TYPES, type VehicleType } from '../domain/vehicle';

/** A reference the page may show: no control or format character, at most 128 characters. */
const SHOWN_REFERENCE = /^[^\p{Cc}\p{Cf}]{1,128}$/u;

function shownReference(reference: string | undefined): string | undefined {
  const trimmed = reference?.trim();
  return trimmed !== undefined && SHOWN_REFERENCE.test(trimmed) ? trimmed : undefined;
}

const isVehicle = (value: string): value is VehicleType =>
  (VEHICLE_TYPES as readonly string[]).includes(value);

/**
 * {@link DeliveryRoutes} over delivery's `DeliveryDispatchView` (system context): the pickup and
 * drop-off points and the quoted vehicle; and over `DeliveryReferences`, the merchant's order
 * reference for the recipient's tracking page (package 54). Addresses and postcodes are not kept.
 */
export class DeliveryDispatchRoutes implements DeliveryRoutes {
  constructor(
    private readonly view: DeliveryDispatchView,
    private readonly references: DeliveryReferences,
  ) {}

  async routeOf(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryRoute | undefined> {
    const found = await this.view.forDispatch(context, deliveryId);
    if (found === undefined) return undefined;
    const reference = shownReference(
      (await this.references.referenceFor(context, deliveryId))?.externalReference,
    );
    return {
      pickup: found.pickup.point,
      dropoff: found.dropoff.point,
      ...(isVehicle(found.vehicle) ? { vehicle: found.vehicle } : {}),
      ...(reference === undefined ? {} : { reference }),
    };
  }
}

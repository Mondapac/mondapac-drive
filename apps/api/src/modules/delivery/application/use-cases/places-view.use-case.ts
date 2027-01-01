import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, GeoPoint, Id, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isAutomaticArrival, type DeliveryState, type Stop } from '../../domain/delivery';
import type { DeliveryStatus } from '../../domain/delivery-status';
import { DELIVERY_VIEW } from '../../contracts/permissions';
import { ACCESS_DENIED, isAdmin, type DeliveryAccessDependencies } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DeliveryRef } from './merchant-deliveries.use-case';

// What `places` reads of one delivery (package 94): the stops' addresses and points, never a
// contact, and whether each arrival was the courier's or the geofence's.

export interface PlaceStop {
  readonly address: string;
  readonly postcode: string;
  readonly point: GeoPoint;
  readonly geocodePrecision: 'address' | 'postcode' | null;
}

/** The last arrival recorded at a stop. */
export interface StopArrival {
  readonly at: Temporal.Instant;
  readonly automatic: boolean;
}

export interface DeliveryForPlaces {
  readonly status: DeliveryStatus;
  readonly courierId: string | null;
  readonly pickup: PlaceStop;
  readonly dropoff: PlaceStop;
  readonly arrivals: {
    readonly pickup: StopArrival | null;
    readonly dropoff: StopArrival | null;
  };
}

function placeStop(stop: Stop): PlaceStop {
  return {
    address: stop.address,
    postcode: stop.postcode,
    point: stop.point,
    geocodePrecision: stop.geocodePrecision ?? null,
  };
}

/** The places view of a stored delivery. */
export function placesViewOf(delivery: DeliveryState): DeliveryForPlaces {
  const arrival = (type: string): StopArrival | null => {
    const entry = delivery.history.filter((item) => item.type === type).at(-1);
    return entry === undefined ? null : { at: entry.at, automatic: isAutomaticArrival(entry) };
  };
  return {
    status: delivery.status,
    courierId: delivery.courierId ?? null,
    pickup: placeStop(delivery.pickup),
    dropoff: placeStop(delivery.dropoff),
    arrivals: {
      pickup: arrival('arrived_at_pickup'),
      dropoff: arrival('arrived_at_dropoff'),
    },
  };
}

/** Places' read of a delivery (rule `system`). */
export class DeliveryPlacesView extends UseCase<
  DeliveryRef,
  DeliveryForPlaces | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-places',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForPlaces | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.deliveries.findById(market, input.deliveryId)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok(read.value === undefined ? undefined : placesViewOf(read.value));
  }
}

/** The most deliveries one read of stops takes. */
export const MAX_STOPS_READ = 100;

export interface StopsOfDelivery {
  readonly deliveryId: Id<'Delivery'>;
  readonly pickup: PlaceStop;
  readonly dropoff: PlaceStop;
}

/**
 * The stops of many deliveries at once, for the panel's address warnings. Rule `permissions
 * [delivery.delivery.view]`; admins only. Unknown ids are left out; no contact is answered.
 */
export class ViewStopsOfDeliveries extends UseCase<
  { readonly deliveryIds: readonly Id<'Delivery'>[] },
  readonly StopsOfDelivery[],
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-stops-of-deliveries',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryIds: readonly Id<'Delivery'>[] },
  ): Promise<Result<readonly StopsOfDelivery[], DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const found = await this.deps.deliveries.stopsOf(
          market,
          input.deliveryIds.slice(0, MAX_STOPS_READ),
        );
        return ok(
          found.map((item) => ({
            deliveryId: item.id,
            pickup: placeStop(item.pickup),
            dropoff: placeStop(item.dropoff),
          })),
        );
      },
      { readOnly: true },
    );
  }
}

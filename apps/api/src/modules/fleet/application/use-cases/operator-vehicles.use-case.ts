import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COURIER_VIEW, VEHICLE_MANAGE } from '../../contracts/permissions';
import { vehicleCapacitySet, vehicleDeactivated } from '../../domain/audit-actions';
import { deactivateVehicle, setVehicleCapacity, type CourierState } from '../../domain/courier';
import type { VehicleCapacity, VehicleType } from '../../domain/vehicle';
import { isOperator } from '../access';
import { forbidden, type FleetFailure } from '../failure';
import type { FleetDependencies } from '../fleet-dependencies';
import type { VehicleListRow } from '../ports';

// An operator's changes to a courier's vehicle, each audited with the operator who made it.

type Outcome<T> = Promise<Result<T, FleetFailure>>;

export interface CourierVehicleRef {
  readonly courierId: Id<'Courier'>;
  readonly vehicleId: Id<'Vehicle'>;
}

/** Takes a courier's vehicle out of use. Rule `permissions [fleet.vehicle.manage]`. */
export class DeactivateCourierVehicle extends UseCase<
  CourierVehicleRef,
  CourierState,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.deactivate-courier-vehicle',
    rule: { kind: 'permissions', allOf: [VEHICLE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FleetDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CourierVehicleRef): Outcome<CourierState> {
    if (!isOperator(context)) return Promise.resolve(err(forbidden()));
    const { vehicleId } = input;
    return this.deps.changes.apply(
      context,
      { id: input.courierId },
      {
        allowed: () => true,
        decide: (courier) => deactivateVehicle(courier, vehicleId),
        audit: (_before, after) =>
          vehicleDeactivated.entry(vehicleId, { after: { courierId: after.id } }),
      },
    );
  }
}

export interface VehicleCapacityInput extends CourierVehicleRef {
  readonly capacity: VehicleCapacity;
}

/**
 * Replaces a vehicle's capacity with the operator's measure (dispatch matches parcels on it).
 * Rule `permissions [fleet.vehicle.manage]`.
 */
export class SetVehicleCapacity extends UseCase<VehicleCapacityInput, CourierState, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.set-vehicle-capacity',
    rule: { kind: 'permissions', allOf: [VEHICLE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FleetDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: VehicleCapacityInput): Outcome<CourierState> {
    if (!isOperator(context)) return Promise.resolve(err(forbidden()));
    const { vehicleId, capacity } = input;
    return this.deps.changes.apply(
      context,
      { id: input.courierId },
      {
        allowed: () => true,
        decide: (courier) => setVehicleCapacity(courier, vehicleId, capacity),
        audit: (before, after) => {
          const old = before.vehicles.find((v) => v.id === vehicleId)!;
          return vehicleCapacitySet.entry(vehicleId, {
            before: { maxWeightGrams: old.maxWeightGrams, maxVolumeLitres: old.maxVolumeLitres },
            after: { courierId: after.id, ...capacity },
          });
        },
      },
    );
  }
}

/** The largest page of the vehicle list. */
export const MAX_VEHICLE_PAGE = 100;

export interface ListVehiclesInput {
  readonly type?: VehicleType;
  /** In use (true) or taken out of use (false); both when absent. */
  readonly active?: boolean;
  /** With a cold box (insulated or refrigerated) or without; both when absent. */
  readonly coldChain?: boolean;
  /** `next` of the previous page; absent for the first page. */
  readonly after?: Id<'Vehicle'>;
  readonly limit: number;
}

export interface VehiclePage {
  /** Oldest first. */
  readonly items: readonly VehicleListRow[];
  /** The `after` of the next page, or null when this page was the last. */
  readonly next: Id<'Vehicle'> | null;
}

/**
 * The vehicles of the Market with their couriers, for the panel's Vehicles page (owner's
 * mockup). Rule `permissions [fleet.courier.view]`, admins only.
 */
export class ListVehicles extends UseCase<ListVehiclesInput, VehiclePage, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.list-vehicles',
    rule: { kind: 'permissions', allOf: [COURIER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FleetDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListVehiclesInput): Outcome<VehiclePage> {
    if (!isOperator(context)) return err(forbidden());
    const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_VEHICLE_PAGE);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => {
        // One row more than the page tells whether another page exists.
        const rows = await this.deps.couriers.listVehicles(market, {
          ...(input.type === undefined ? {} : { type: input.type }),
          ...(input.active === undefined ? {} : { active: input.active }),
          ...(input.coldChain === undefined ? {} : { coldChain: input.coldChain }),
          ...(input.after === undefined ? {} : { after: input.after }),
          limit: limit + 1,
        });
        const items = rows.slice(0, limit);
        return ok({ items, next: rows.length > limit ? items[items.length - 1]!.id : null });
      },
      { readOnly: true },
    );
  }
}

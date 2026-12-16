import { Temporal, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { isAtLeast, type Temperature, type VehicleType } from './courier';

/** What a delivery needs from the courier who carries it. */
export interface DispatchRequirements {
  readonly serviceAreaCode: string;
  readonly pickup: GeoPoint;
  /** The vehicle the delivery was priced for; a larger vehicle may carry it too. */
  readonly minimumVehicle: VehicleType;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
}

/** A courier who is on shift and free, with what their vehicle can carry (fleet). */
export interface AvailableCourier {
  readonly courierId: Id<'Courier'>;
  readonly vehicle: {
    readonly type: VehicleType;
    readonly maxWeightGrams: number;
    readonly maxVolumeLitres: number;
    /** The temperatures the vehicle's equipment keeps: chilled and frozen need cold-chain gear. */
    readonly temperatures: readonly Temperature[];
  };
  readonly serviceAreaCodes: readonly string[];
  /** Since when the courier has had no delivery; the longest idle goes first on a tie. */
  readonly idleSince: Temporal.Instant;
  /** An employee (paid by the hour) rather than a gig contractor. */
  readonly employed: boolean;
  /**
   * Carries a delivery now (handoff 82): only asked for with soon-free or stacking on or in
   * shadow, and never offered by the classic ranking.
   */
  readonly busy?: boolean;
  /** The deliveries a busy courier carries now, picked up or not (fleet, handoff 82). */
  readonly carrying?: readonly Id<'Delivery'>[];
}

/** A courier's last known distance from the pickup (tracking). */
export interface NearbyCourier {
  readonly courierId: Id<'Courier'>;
  readonly distanceMetres: number;
  /** The last live position, for a road ETA (smart dispatch). */
  readonly point?: GeoPoint;
}

/** A courier who may be offered the delivery, in offer order. */
export interface RankedCandidate {
  readonly courierId: Id<'Courier'>;
  readonly vehicle: VehicleType;
  readonly distanceMetres: number;
  /** The ETA to the pickup, when smart dispatch ranked the courier. */
  readonly etaSeconds?: number;
}

/** Whether a courier's vehicle, equipment and service areas fit the delivery. */
export function canCarry(courier: AvailableCourier, needs: DispatchRequirements): boolean {
  const { vehicle } = courier;
  return (
    isAtLeast(vehicle.type, needs.minimumVehicle) &&
    vehicle.maxWeightGrams >= needs.weightGrams &&
    vehicle.maxVolumeLitres >= needs.volumeLitres &&
    vehicle.temperatures.includes(needs.temperature) &&
    courier.serviceAreaCodes.includes(needs.serviceAreaCode)
  );
}

/**
 * The couriers to offer the delivery to, best first: those who are both available and near,
 * can carry the parcel, are within the search radius and are not excluded (already offered,
 * or dropped this delivery). Ranked by distance, then by idle time (longest idle first), then
 * by courier id so that the order never depends on the order of the inputs. With
 * `preferEmployed`, every employee comes before every gig courier, each group ranked so.
 */
export function rankCandidates(
  needs: DispatchRequirements,
  available: readonly AvailableCourier[],
  nearby: readonly NearbyCourier[],
  options: {
    readonly searchRadiusMetres: number;
    readonly exclude: ReadonlySet<string>;
    /** Employees first, then the others (setting `dispatch.preferEmployed`). */
    readonly preferEmployed?: boolean;
  },
): RankedCandidate[] {
  const distances = new Map<string, number>();
  for (const near of nearby) {
    const known = distances.get(near.courierId);
    if (known === undefined || near.distanceMetres < known) {
      distances.set(near.courierId, near.distanceMetres);
    }
  }
  const ranked: (RankedCandidate & {
    readonly idleSince: Temporal.Instant;
    readonly employed: boolean;
  })[] = [];
  const seen = new Set<string>();
  for (const courier of available) {
    if (seen.has(courier.courierId) || options.exclude.has(courier.courierId)) continue;
    seen.add(courier.courierId);
    const distanceMetres = distances.get(courier.courierId);
    if (distanceMetres === undefined || distanceMetres > options.searchRadiusMetres) continue;
    if (!canCarry(courier, needs)) continue;
    ranked.push({
      courierId: courier.courierId,
      vehicle: courier.vehicle.type,
      distanceMetres,
      idleSince: courier.idleSince,
      employed: courier.employed,
    });
  }
  const group = (candidate: { readonly employed: boolean }) =>
    options.preferEmployed === true && !candidate.employed ? 1 : 0;
  ranked.sort(
    (a, b) =>
      group(a) - group(b) ||
      a.distanceMetres - b.distanceMetres ||
      Temporal.Instant.compare(a.idleSince, b.idleSince) ||
      (a.courierId < b.courierId ? -1 : a.courierId > b.courierId ? 1 : 0),
  );
  return ranked.map(({ courierId, vehicle, distanceMetres }) => ({
    courierId,
    vehicle,
    distanceMetres,
  }));
}

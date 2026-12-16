import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import type { VehicleType } from './courier';
import {
  couriersNotToOffer,
  pendingOffers,
  type DispatchJob,
  type JobStatus,
} from './dispatch-job';
import { rankCandidates, type AvailableCourier, type NearbyCourier } from './matching';

/**
 * The job statuses the dispatch board shows (handoff 63): waiting to open, offering, assigned
 * and exhausted. A COLLECTED job is the delivery's from then on (the board reads picked-up
 * deliveries from delivery) and a CANCELLED one is over.
 */
export const BOARD_JOB_STATUSES = [
  'WAITING',
  'OFFERING',
  'ASSIGNED',
  'EXHAUSTED',
] as const satisfies readonly JobStatus[];

/** A courier the dispatcher may assign, nearest first, with what the board shows about them. */
export interface CourierSuggestion {
  readonly courierId: Id<'Courier'>;
  /** The smallest of the courier's vehicles that carries the parcel. */
  readonly vehicle: VehicleType;
  /** The vehicle keeps chilled or frozen goods (a cold box or a refrigerated vehicle). */
  readonly coldBox: boolean;
  /** From the courier's last live position to the pickup. */
  readonly distanceMetres: number;
  readonly idleSince: Temporal.Instant;
  /** Declined this delivery or dropped it: automatic offers skip them, a dispatcher may not. */
  readonly declined: boolean;
  /** Holds an offer for this delivery right now. */
  readonly offeredNow: boolean;
}

/**
 * The couriers to suggest for a job, best first: available, near the pickup within the search
 * radius and able to carry the parcel, ranked as dispatch's own offers rank them (distance, then
 * longest idle). Unlike an automatic wave, a courier who declined or holds an offer is kept and
 * marked, so a dispatcher can still choose them. At most `limit`.
 */
export function suggestCouriers(
  job: DispatchJob,
  available: readonly AvailableCourier[],
  nearby: readonly NearbyCourier[],
  options: {
    readonly searchRadiusMetres: number;
    readonly limit: number;
    readonly preferEmployed?: boolean;
  },
): CourierSuggestion[] {
  const byId = new Map(available.map((courier) => [courier.courierId as string, courier]));
  const declined = couriersNotToOffer(job);
  const offered = new Set<string>(pendingOffers(job).map((offer) => offer.courierId));
  return rankCandidates(job.requirements, available, nearby, {
    searchRadiusMetres: options.searchRadiusMetres,
    preferEmployed: options.preferEmployed ?? false,
    exclude: new Set(job.assignment === undefined ? [] : [job.assignment.courierId]),
  })
    .slice(0, options.limit)
    .map((candidate) => {
      const courier = byId.get(candidate.courierId) as AvailableCourier;
      return {
        courierId: candidate.courierId,
        vehicle: candidate.vehicle,
        coldBox: courier.vehicle.temperatures.some((t) => t !== 'ambient'),
        distanceMetres: candidate.distanceMetres,
        idleSince: courier.idleSince,
        declined: declined.has(candidate.courierId),
        offeredNow: offered.has(candidate.courierId),
      };
    });
}

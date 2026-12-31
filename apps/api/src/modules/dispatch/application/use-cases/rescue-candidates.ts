import {
  ok,
  type CallContext,
  type Clock,
  type GeoPoint,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { VehicleType } from '../../domain/courier';
import { couriersNotToOffer, type DispatchJob } from '../../domain/dispatch-job';
import type { DispatchSettings } from '../../domain/dispatch-settings';
import type { RescueCandidate, WatchRecord } from '../../domain/eta-watch';
import { rankCandidates } from '../../domain/matching';
import type {
  CourierAvailability,
  CourierHoldRepository,
  CourierProximity,
  DispatchJobRepository,
  PickupTravelTimes,
} from '../ports';

/** The most candidates one rescue weighs (by road time) and shows. */
export const RESCUE_CANDIDATES = 5;

/** A courier who could take a delivery over, as the rescue options show them. */
export interface RescueOption extends RescueCandidate {
  readonly vehicle: VehicleType;
  readonly coldBox: boolean;
  /** Straight line from the courier's last position to the pickup. */
  readonly distanceMetres: number;
}

export interface RescueCandidatesDependencies {
  readonly availability: CourierAvailability;
  readonly proximity: CourierProximity;
  readonly travel: PickupTravelTimes;
  readonly jobs: DispatchJobRepository;
  readonly holds: CourierHoldRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * The couriers who could take a delivery over (handoff 96), soonest at the drop-off first:
 * available in fleet, near the pickup, able to carry the parcel, not busy with an offer or
 * another job, not the courier who has it and not one who declined it. With `skipHeld`, also not
 * a courier a dispatcher keeps out of automatic dispatch (the watch's own rescue). Each with the
 * predicted seconds to the drop-off: the road time to the pickup (straight line when routing has
 * no answer), a stop's minutes, then the trip the watch measured (the same for anyone). The
 * nearest few by straight line are timed; at most {@link RESCUE_CANDIDATES}.
 */
export async function rescueCandidates(
  deps: RescueCandidatesDependencies,
  context: CallContext,
  job: DispatchJob,
  settings: DispatchSettings,
  record: WatchRecord | undefined,
  options: { readonly skipHeld: boolean },
): Promise<RescueOption[]> {
  const { market } = context;
  const needs = job.requirements;
  const now = deps.clock.now();
  const [everyone, nearby] = await Promise.all([
    deps.availability.findEligibleCouriers(context, needs),
    deps.proximity.nearestCouriers(context, needs.pickup, {
      radiusMetres: settings.searchRadiusMetres,
      limit: settings.candidateLimit * 3,
    }),
  ]);
  const ids = everyone.map((courier) => courier.courierId);
  const blocked = await deps.unitOfWork.run(
    market,
    async () => {
      const [busy, held] = await Promise.all([
        deps.jobs.busyCouriers(market, ids, now),
        options.skipHeld ? deps.holds.held(market, ids) : Promise.resolve(new Set<string>()),
      ]);
      return ok(new Set<string>([...busy, ...held]));
    },
    { readOnly: true },
  );
  // A failed read must not suggest a busy courier: nobody.
  if (!blocked.ok) return [];
  const exclude = new Set<string>([...couriersNotToOffer(job), ...blocked.value]);
  if (job.assignment !== undefined) exclude.add(job.assignment.courierId);
  const ranked = rankCandidates(needs, everyone, nearby, {
    searchRadiusMetres: settings.searchRadiusMetres,
    exclude,
    preferEmployed: false,
  }).slice(0, RESCUE_CANDIDATES);
  if (ranked.length === 0) return [];
  const byId = new Map(everyone.map((courier) => [courier.courierId as string, courier]));
  const points = new Map<string, GeoPoint>();
  for (const near of nearby) {
    if (near.point !== undefined && !points.has(near.courierId)) {
      points.set(near.courierId, near.point);
    }
  }
  const origins = ranked.map((candidate) => points.get(candidate.courierId));
  const known = origins.filter((point): point is GeoPoint => point !== undefined);
  const vehicle = needs.minimumVehicle;
  const timed =
    settings.etaWatch.etaSource === 'osrm' && known.length > 0
      ? await deps.travel.secondsTo(market, known, needs.pickup, vehicle, 'osrm')
      : undefined;
  const stopSeconds = settings.serviceMinutesPerStop * 60;
  const legSeconds = record?.legSeconds ?? 0;
  let next = 0;
  const found: RescueOption[] = [];
  for (const [index, candidate] of ranked.entries()) {
    const courier = byId.get(candidate.courierId);
    if (courier === undefined) continue;
    const point = origins[index];
    let toPickup: number;
    if (point === undefined) {
      // No point to time from: the straight line at the planner's speed.
      toPickup = (candidate.distanceMetres / 1000 / settings.averageSpeedKmh) * 3600;
    } else {
      const road = timed?.[next] ?? null;
      next += 1;
      toPickup = road ?? deps.travel.straightSeconds(market, point, needs.pickup, vehicle);
    }
    found.push({
      courierId: candidate.courierId,
      vehicle: candidate.vehicle,
      coldBox: courier.vehicle.temperatures.some((t) => t !== 'ambient'),
      distanceMetres: candidate.distanceMetres,
      employed: courier.employed,
      etaSeconds: Math.round(toPickup + stopSeconds + legSeconds),
    });
  }
  return found.sort(
    (a, b) =>
      a.etaSeconds - b.etaSeconds ||
      (a.courierId < b.courierId ? -1 : a.courierId > b.courierId ? 1 : 0),
  );
}

/** Seconds from now to the record's predicted arrival, while a courier heads to the pickup. */
export function currentEtaSeconds(
  record: WatchRecord | undefined,
  job: DispatchJob,
  now: Temporal.Instant,
): number | null {
  if (record === undefined || record.closed || record.predictedAt === null) return null;
  if (record.phase !== 'to-pickup' || job.assignment === undefined) return null;
  if (record.courierId !== job.assignment.courierId) return null;
  return Math.max(0, Math.round(record.predictedAt.since(now).total('seconds')));
}

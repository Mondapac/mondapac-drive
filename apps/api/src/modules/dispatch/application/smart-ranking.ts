import { Inject, Injectable } from '@nestjs/common';
import {
  ok,
  type CallContext,
  type Clock,
  type Id,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { couriersNotToOffer, type DispatchJob, type OfferStops } from '../domain/dispatch-job';
import type { DispatchSettings } from '../domain/dispatch-settings';
import {
  rankCandidates,
  type AvailableCourier,
  type NearbyCourier,
  type RankedCandidate,
} from '../domain/matching';
import {
  escalationFor,
  nearestForEta,
  scoreCandidates,
  withinColdLimit,
  type CandidateFacts,
  type EtaKind,
  type ScoredCandidate,
} from '../domain/smart-dispatch';
import {
  COURIER_AVAILABILITY,
  COURIER_HOLDS,
  COURIER_PROXIMITY,
  COURIER_RANKING,
  DISPATCH_JOB_REPOSITORY,
  PICKUP_TRAVEL_TIMES,
  SMART_DISPATCH_METRICS,
  type CourierAvailability,
  type CourierHoldRepository,
  type CourierProximity,
  type CourierRanking,
  type DispatchJobRepository,
  type PickupTravelTimes,
  type SmartDispatchMetrics,
} from './ports';

/** How far back acceptance and on-time rates are read for ranking. */
export const RANKING_HISTORY_DAYS = 30;

/** The candidates of one wave, ranked both ways. */
export interface Ranking {
  /** The classic order: distance, then idle (what dispatch offers with scoring off or in shadow). */
  readonly classic: readonly RankedCandidate[];
  /** The smart order with each courier's cost; absent when every smart feature is off. */
  readonly smart?: readonly ScoredCandidate[];
  /** How many couriers this round's wave goes to (escalation). */
  readonly waveSize: number;
  /** The search radius this round used (escalation). */
  readonly searchRadiusMetres: number;
}

/** Whether any smart feature computes a choice (on or in shadow). */
export function smartWanted(settings: DispatchSettings): boolean {
  return settings.smart.scoring !== 'off' || settings.smart.employeeDirect !== 'off';
}

/**
 * Finds and ranks the couriers for a job's next wave (handoff 80). Candidates are those fleet
 * calls available, near the pickup within the (escalated) radius and able to carry the parcel,
 * less those who declined or dropped the delivery, those a dispatcher keeps out of automatic
 * dispatch, and those busy with an offer or a job (the busy guard). With a smart feature on or
 * in shadow, they are also ranked by cost: road ETA for the nearest few (straight line for the
 * rest, and whenever routing fails), cold-chain time limit, employee lead, idle, fairness and
 * reliability. Read before the job's unit opens, as the system actor.
 */
@Injectable()
export class SmartRanking {
  constructor(
    @Inject(COURIER_AVAILABILITY) private readonly availability: CourierAvailability,
    @Inject(COURIER_PROXIMITY) private readonly proximity: CourierProximity,
    @Inject(COURIER_RANKING) private readonly ranking: CourierRanking,
    @Inject(PICKUP_TRAVEL_TIMES) private readonly travel: PickupTravelTimes,
    @Inject(DISPATCH_JOB_REPOSITORY) private readonly jobs: DispatchJobRepository,
    @Inject(COURIER_HOLDS) private readonly holds: CourierHoldRepository,
    @Inject(SMART_DISPATCH_METRICS) private readonly metrics: SmartDispatchMetrics,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async rank(
    context: CallContext,
    job: DispatchJob,
    settings: DispatchSettings,
    stops: OfferStops | undefined,
    options: { readonly smart: boolean },
  ): Promise<Ranking> {
    const { market } = context;
    const needs = job.requirements;
    const now = this.clock.now();
    const { searchRadiusMetres, waveSize } = escalationFor(job.round + 1, settings, settings.smart);
    const [available, nearby] = await Promise.all([
      this.availability.findEligibleCouriers(context, needs),
      this.proximity.nearestCouriers(context, needs.pickup, {
        radiusMetres: searchRadiusMetres,
        // Over-fetched: positions of couriers who are busy or of another service area may come
        // first (Hassan S59-16); tracking caps the count by the Market's maximum.
        limit: settings.candidateLimit * 3,
      }),
    ]);
    const ids = available.map((courier) => courier.courierId);
    const blocked = await this.unitOfWork.run(
      market,
      async () => {
        const [busy, held] = await Promise.all([
          this.jobs.busyCouriers(market, ids, now),
          this.holds.held(market, ids),
        ]);
        return ok(new Set<string>([...busy, ...held]));
      },
      { readOnly: true },
    );
    // A failed read must not offer a busy or held courier: nobody this wave.
    if (!blocked.ok) return { classic: [], waveSize, searchRadiusMetres };
    const exclude = new Set<string>([...couriersNotToOffer(job), ...blocked.value]);
    const classic = rankCandidates(needs, available, nearby, {
      searchRadiusMetres,
      exclude,
      preferEmployed: settings.preferEmployed,
    }).slice(0, settings.candidateLimit);
    if (!options.smart || classic.length === 0) return { classic, waveSize, searchRadiusMetres };
    const smart = await this.score(context, job, settings, stops, classic, available, nearby, now);
    return { classic, smart, waveSize, searchRadiusMetres };
  }

  private async score(
    context: CallContext,
    job: DispatchJob,
    settings: DispatchSettings,
    stops: OfferStops | undefined,
    classic: readonly RankedCandidate[],
    available: readonly AvailableCourier[],
    nearby: readonly NearbyCourier[],
    now: Temporal.Instant,
  ): Promise<ScoredCandidate[]> {
    const smart = settings.smart;
    const byId = new Map(available.map((courier) => [courier.courierId as string, courier]));
    const points = new Map<string, NearbyCourier>();
    for (const near of nearby) {
      const known = points.get(near.courierId);
      if (known === undefined || near.distanceMetres < known.distanceMetres) {
        points.set(near.courierId, near);
      }
    }
    const today = now.toZonedDateTimeISO(settings.timeZone).startOfDay().toInstant();
    const facts = await this.ranking.factsOf(
      context,
      classic.map((c) => c.courierId),
      { history: now.subtract({ hours: 24 * RANKING_HISTORY_DAYS }), today, now },
    );
    const candidates: CandidateFacts[] = classic.map((candidate) => {
      const courier = byId.get(candidate.courierId);
      const known = facts.get(candidate.courierId);
      const point = points.get(candidate.courierId)?.point;
      return {
        courierId: candidate.courierId,
        vehicle: candidate.vehicle,
        employed: courier?.employed === true,
        distanceMetres: candidate.distanceMetres,
        ...(point === undefined ? {} : { point }),
        idleSince: courier?.idleSince ?? now,
        acceptanceRate: known?.acceptanceRate ?? null,
        onTimeRate: known?.onTimeRate ?? null,
        deliveredToday: known?.deliveredToday ?? 0,
      };
    });
    const etas = await this.etas(context, job, settings, candidates);
    // Cold chain: drop a courier who cannot reach the pickup and the drop-off in time.
    const tripMetres = stops?.tripDistanceMetres ?? job.stops?.tripDistanceMetres ?? 0;
    const tripSeconds = tripMetres / (settings.averageSpeedKmh / 3.6);
    const fit = candidates.filter((candidate) =>
      withinColdLimit(
        job.requirements.temperature,
        etas.get(candidate.courierId)?.seconds ?? 0,
        tripSeconds,
        smart,
      ),
    );
    return scoreCandidates(fit, etas, smart, {
      now,
      preferEmployed: settings.preferEmployed,
    });
  }

  /**
   * Each candidate's ETA to the pickup: straight line for all, then road times for the nearest
   * `topK` by the Market's source. Hybrid: OSRM for the top K, then Google for the OSRM top
   * `googleTop`. A failed or capped source keeps the estimate it replaced (and is counted).
   */
  private async etas(
    context: CallContext,
    job: DispatchJob,
    settings: DispatchSettings,
    candidates: readonly CandidateFacts[],
  ): Promise<Map<string, { seconds: number; kind: EtaKind }>> {
    const { market } = context;
    const pickup = job.requirements.pickup;
    const eta = settings.smart.eta;
    const result = new Map<string, { seconds: number; kind: EtaKind }>();
    for (const candidate of candidates) {
      const seconds =
        candidate.point === undefined
          ? candidate.distanceMetres / (settings.averageSpeedKmh / 3.6)
          : this.travel.straightSeconds(market, candidate.point, pickup, candidate.vehicle);
      result.set(candidate.courierId, { seconds, kind: 'straight' });
    }
    if (eta.source === 'straight') return result;
    const located = candidates.filter(
      (c): c is CandidateFacts & { point: NonNullable<CandidateFacts['point']> } =>
        c.point !== undefined,
    );
    const road = async (
      group: readonly (CandidateFacts & { point: NonNullable<CandidateFacts['point']> })[],
      source: 'osrm' | 'google',
    ) => {
      if (group.length === 0) return;
      // One call per vehicle type: the road and speed differ.
      const byVehicle = new Map<string, typeof group>();
      for (const c of group) byVehicle.set(c.vehicle, [...(byVehicle.get(c.vehicle) ?? []), c]);
      for (const [, members] of byVehicle) {
        const first = members[0];
        if (first === undefined) continue;
        const answer = await this.travel.secondsTo(
          market,
          members.map((m) => m.point),
          pickup,
          first.vehicle,
          source,
        );
        if (answer === undefined) {
          this.metrics.etaFallback(market.marketId, source);
          continue;
        }
        members.forEach((member, index) => {
          const seconds = answer[index];
          if (seconds !== null && seconds !== undefined && Number.isFinite(seconds)) {
            result.set(member.courierId, { seconds, kind: source });
          }
        });
      }
    };
    const top = nearestForEta(located, eta.topK);
    if (eta.source === 'osrm' || eta.source === 'hybrid') await road(top, 'osrm');
    if (eta.source === 'google') await road(top, 'google');
    if (eta.source === 'hybrid' && eta.googleTop > 0) {
      const best = [...top]
        .sort(
          (a, b) =>
            (result.get(a.courierId)?.seconds ?? 0) - (result.get(b.courierId)?.seconds ?? 0) ||
            (a.courierId < b.courierId ? -1 : 1),
        )
        .slice(0, eta.googleTop);
      await road(best, 'google');
    }
    return result;
  }
}

/** The first of a ranking, as a candidate an offer or an assignment can use. */
export function asCandidate(scored: ScoredCandidate): RankedCandidate {
  return {
    courierId: scored.courierId,
    vehicle: scored.vehicle,
    distanceMetres: scored.distanceMetres,
    etaSeconds: scored.etaSeconds,
  };
}

/** Every courier of a ranking (classic and smart), once, as the lock and the busy guard take them. */
export function candidateIds(ranking: Ranking): Id<'Courier'>[] {
  return [
    ...new Set<Id<'Courier'>>([
      ...ranking.classic.map((candidate) => candidate.courierId),
      ...(ranking.smart ?? []).map((candidate) => candidate.courierId),
    ]),
  ];
}

/** The ranking without these couriers (busy since it was read), in the same order. */
export function withoutCouriers(ranking: Ranking, out: ReadonlySet<string>): Ranking {
  return {
    ...ranking,
    classic: ranking.classic.filter((candidate) => !out.has(candidate.courierId)),
    ...(ranking.smart === undefined
      ? {}
      : { smart: ranking.smart.filter((candidate) => !out.has(candidate.courierId)) }),
  };
}

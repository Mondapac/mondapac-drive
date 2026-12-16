import {
  ok,
  type CallContext,
  type Clock,
  type GeoPoint,
  type Id,
  type MarketContext,
  type MarketId,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MetricsRegistry } from '../../../platform/metrics/metrics-registry';
import type { TravelTimeMatrix } from '../../../platform/routing';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CourierRankingFacts } from '../../fleet';
import type {
  CourierRanking,
  CourierRankingFacts as RankingFactsOfCourier,
  PickupTravelTimes,
  RoutingUsageRepository,
  SmartDispatchMetrics,
} from '../application/ports';
import type { VehicleType } from '../domain/courier';

/** {@link CourierRanking} over fleet's `CourierRankingFacts`, asked as the calling system. */
export class FleetCourierRanking implements CourierRanking {
  constructor(private readonly fleet: CourierRankingFacts) {}

  async factsOf(
    context: CallContext,
    courierIds: readonly Id<'Courier'>[],
    since: {
      readonly history: Temporal.Instant;
      readonly today: Temporal.Instant;
      readonly now: Temporal.Instant;
    },
  ): Promise<ReadonlyMap<string, RankingFactsOfCourier>> {
    return this.fleet.factsOf(context, courierIds, since);
  }
}

/**
 * {@link PickupTravelTimes} over platform routing's travel-time matrix, with the Market's monthly
 * Google cap (`dispatch.smart.eta.googleMonthlyCap`, read per call: a change applies at once)
 * counted in `dispatch.routing_usage` per calendar month (UTC), in its own small unit, so the
 * cap holds across API processes and restarts (package 81). Over the cap, or when the count
 * cannot be taken, Google is not asked and the ranking keeps its OSRM or straight-line ETA.
 */
export class RoutingPickupTravelTimes implements PickupTravelTimes {
  constructor(
    private readonly matrix: TravelTimeMatrix,
    private readonly markets: MarketRegistry,
    private readonly usage: RoutingUsageRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  secondsTo(
    market: MarketContext,
    origins: readonly GeoPoint[],
    destination: GeoPoint,
    vehicle: VehicleType,
    source: 'osrm' | 'google',
  ) {
    const cap = this.markets.get(market.marketId).dispatch.smart.eta.googleMonthlyCap;
    const takeElements = async (elements: number): Promise<boolean> => {
      const month = routingMonth(this.clock.now());
      const taken = await this.unitOfWork.run(market, async () =>
        ok(await this.usage.take(market, { month, provider: 'google', elements, cap })),
      );
      return taken.ok && taken.value;
    };
    return this.matrix.secondsTo(market, origins, destination, vehicle, source, { takeElements });
  }

  straightSeconds(market: MarketContext, from: GeoPoint, to: GeoPoint, vehicle: VehicleType) {
    return this.matrix.straightSeconds(market, from, to, vehicle);
  }
}

/** The calendar month (UTC) paid routing is counted in, as `YYYY-MM`. */
export function routingMonth(now: Temporal.Instant): string {
  return now.toString().slice(0, 7);
}

/** Seconds buckets for accept time and ETA error. */
const SECONDS_BUCKETS = [15, 30, 60, 120, 300, 600, 1200];

/** {@link SmartDispatchMetrics} on the platform registry (handoff 58): labels are short codes. */
export class RegistrySmartDispatchMetrics implements SmartDispatchMetrics {
  readonly #shadow;
  readonly #eta;
  readonly #fallback;
  readonly #accept;
  readonly #etaError;
  readonly #ended;
  readonly #assigned;
  readonly #busy;
  readonly #batchJobs;
  readonly #batchMatched;

  constructor(registry: MetricsRegistry) {
    this.#shadow = registry.counter(
      'drive_dispatch_shadow_total',
      'Smart dispatch choices in shadow compared with what dispatch did',
      ['market', 'feature', 'agreed'],
    );
    this.#eta = registry.counter(
      'drive_dispatch_eta_source_total',
      'Smart dispatch choices by the source of their ETA',
      ['market', 'source'],
    );
    this.#fallback = registry.counter(
      'drive_dispatch_eta_fallback_total',
      'Road ETA failures that fell back to the straight line',
      ['market', 'source'],
    );
    this.#accept = registry.histogram(
      'drive_dispatch_time_to_accept_seconds',
      'Seconds from an offer to its accept',
      ['market'],
      SECONDS_BUCKETS,
    );
    this.#etaError = registry.histogram(
      'drive_dispatch_pickup_eta_error_seconds',
      'Assignment-to-pickup seconds minus the ETA dispatch expected (0 when early)',
      ['market'],
      SECONDS_BUCKETS,
    );
    this.#ended = registry.counter(
      'drive_dispatch_jobs_ended_total',
      'Dispatch jobs assigned or exhausted',
      ['market', 'outcome'],
    );
    this.#assigned = registry.counter(
      'drive_dispatch_assignments_total',
      'Assignments by method and whether the courier is an employee',
      ['market', 'employed', 'method'],
    );
    this.#busy = registry.counter(
      'drive_dispatch_busy_chosen_total',
      'Jobs given first to a courier who carried one (about to finish, or stacked)',
      ['market', 'kind'],
    );
    this.#batchJobs = registry.counter(
      'drive_dispatch_batch_jobs_total',
      'Jobs taken into batch matching',
      ['market'],
    );
    this.#batchMatched = registry.counter(
      'drive_dispatch_batch_matched_total',
      'Jobs batch matching gave a courier',
      ['market'],
    );
  }

  shadowCompared(
    marketId: MarketId,
    feature: 'scoring' | 'direct' | 'batch' | 'soon-free' | 'stacked',
    agreed: boolean,
  ): void {
    this.#shadow.inc({ market: marketId, feature, agreed: String(agreed) });
  }

  etaSource(marketId: MarketId, kind: 'straight' | 'osrm' | 'google'): void {
    this.#eta.inc({ market: marketId, source: kind });
  }

  etaFallback(marketId: MarketId, source: 'osrm' | 'google'): void {
    this.#fallback.inc({ market: marketId, source });
  }

  timeToAccept(marketId: MarketId, seconds: number): void {
    this.#accept.observe({ market: marketId }, Math.max(0, seconds));
  }

  pickupEtaError(marketId: MarketId, seconds: number): void {
    this.#etaError.observe({ market: marketId }, Math.max(0, seconds));
  }

  jobEnded(marketId: MarketId, outcome: 'assigned' | 'exhausted'): void {
    this.#ended.inc({ market: marketId, outcome });
  }

  assignedTo(marketId: MarketId, employed: boolean, method: 'offer' | 'direct' | 'manual'): void {
    this.#assigned.inc({ market: marketId, employed: String(employed), method });
  }

  busyChosen(marketId: MarketId, kind: 'soon-free' | 'stacked'): void {
    this.#busy.inc({ market: marketId, kind });
  }

  batchRun(marketId: MarketId, jobs: number, matched: number): void {
    this.#batchJobs.inc({ market: marketId }, jobs);
    this.#batchMatched.inc({ market: marketId }, matched);
  }
}

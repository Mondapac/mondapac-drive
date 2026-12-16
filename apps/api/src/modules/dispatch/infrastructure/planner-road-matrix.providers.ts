import type { Provider } from '@nestjs/common';
import type { MarketId } from '@mondapac-drive/shared-kernel';
import { MetricsRegistry } from '../../../platform/metrics/metrics-registry';
import { ROAD_MATRICES, type RoadMatrices } from '../../../platform/routing';
import {
  PLANNER_MATRICES,
  PLANNER_METRICS,
  type PlannerMatrixFallback,
  type PlannerMetrics,
} from '../application/planner-ports';

/** The planner's road matrix metrics (handoff 83) on the process's metrics registry. */
export class RegistryPlannerMetrics implements PlannerMetrics {
  readonly #matrix;
  readonly #shadowRoutes;
  readonly #savedMinutes;

  constructor(registry: MetricsRegistry) {
    this.#matrix = registry.counter(
      'drive_planner_road_matrix_total',
      'Planner road matrices asked: answered by OSRM, from the cache, or a fallback reason',
      ['market', 'outcome'],
    );
    this.#shadowRoutes = registry.counter(
      'drive_planner_shadow_routes_total',
      'Routes planned on straight lines while the road matrix is in shadow',
      ['market'],
    );
    this.#savedMinutes = registry.counter(
      'drive_planner_shadow_saved_minutes_total',
      'Road minutes a road order would have saved over the straight-line order (shadow)',
      ['market'],
    );
  }

  matrix(marketId: MarketId, outcome: 'road' | 'cached' | PlannerMatrixFallback): void {
    this.#matrix.inc({ market: marketId, outcome });
  }

  shadowSaved(marketId: MarketId, minutes: number): void {
    this.#shadowRoutes.inc({ market: marketId });
    if (minutes > 0) this.#savedMinutes.inc({ market: marketId }, minutes);
  }
}

/** The planner's road matrices (platform routing's OSRM table, as it is) and their metrics. */
export const plannerRoadMatrixProviders: Provider[] = [
  {
    provide: PLANNER_MATRICES,
    inject: [ROAD_MATRICES],
    useFactory: (matrices: RoadMatrices) => matrices,
  },
  {
    provide: PLANNER_METRICS,
    inject: [MetricsRegistry],
    useFactory: (registry: MetricsRegistry) => new RegistryPlannerMetrics(registry),
  },
];

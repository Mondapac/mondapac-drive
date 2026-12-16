import { Temporal } from '@mondapac-drive/shared-kernel';
import type { Clock } from '@mondapac-drive/shared-kernel';
import type { CapabilitySpec } from '../capability';
import {
  priceOf,
  type ModelTokenPrice,
  type RouteCatalogue,
  type RouteRow,
} from '../catalogue/route-catalogue';
import type { AiMarketControls } from '../gateway-controls';
import type { ModelGateway } from '../model-gateway';
import { CircuitBreaker } from './circuit-breaker';

/** Why a route cannot be called (the panel's model readiness, and logs). */
export type RouteProblem = 'unknown-model' | 'not-checked' | 'region' | 'no-key' | 'retired';

/** The most attempts one `run` makes, the first route included. */
export const MAX_ATTEMPTS = 3;

/** One route the plan may try, with the price its call is counted at. */
export interface PlannedRoute {
  readonly row: RouteRow;
  readonly price: ModelTokenPrice;
}

/**
 * The AI Gateway's router (lite copy of the marketplace's). For a capability in a Market it
 * builds the ordered list of routes a call may try: the Market's model families for the
 * capability's task type, each expanded to its catalogue rows (the provider's own API first, then
 * Bedrock). A row is kept only when it is usable now: the no-retention and no-training check is
 * recorded, its processing region is one of the Market's regions, its key is set, and it is not
 * past its retirement day. No row left: the capability is off (R8). Lite: no evaluation gate
 * (Drive's admin capabilities are labelled suggestions checked by their schema), no saver model.
 */
export class AiRouter {
  readonly breaker: CircuitBreaker;

  constructor(
    private readonly catalogue: RouteCatalogue,
    private readonly models: ModelGateway,
    private readonly clock: Clock,
  ) {
    this.breaker = new CircuitBreaker(clock);
  }

  /** The routes of a capability in the Market, in the order to try, at most {@link MAX_ATTEMPTS}. */
  plan(spec: CapabilitySpec, controls: AiMarketControls): PlannedRoute[] {
    const families = [...new Set(controls.models[spec.task] ?? [])];
    return families
      .flatMap((family) =>
        this.catalogue
          .routesOf(family)
          .filter((row) => this.rowProblem(row, controls) === null)
          .map((row) => ({ row, price: priceOf(row) })),
      )
      .slice(0, MAX_ATTEMPTS);
  }

  /** Every model family of the route catalogue, sorted: the panel's choices. */
  families(): string[] {
    return this.catalogue.families();
  }

  /**
   * Why a family cannot be called in the Market now (the first route's problem when none is
   * usable), or null when one of its routes is.
   */
  familyProblem(family: string, controls: AiMarketControls): RouteProblem | null {
    const rows = this.catalogue.routesOf(family);
    if (rows.length === 0) return 'unknown-model';
    const problems = rows.map((row) => this.rowProblem(row, controls));
    return problems.includes(null) ? null : problems[0]!;
  }

  /** Why a route row is not usable in the Market now, or null. */
  rowProblem(row: RouteRow, controls: AiMarketControls): RouteProblem | null {
    if (row.dataTerms === null) return 'not-checked';
    const { residency } = controls;
    if (residency.dataResidency !== 'in-market-region') return 'region';
    if (row.region === null || !residency.regions.includes(row.region)) return 'region';
    if (!this.models.routeKeyConfigured(row.route)) return 'no-key';
    if (row.retiresOn !== null) {
      const today = this.clock.now().toZonedDateTimeISO('UTC').toPlainDate();
      if (Temporal.PlainDate.compare(today, Temporal.PlainDate.from(row.retiresOn)) > 0) {
        return 'retired';
      }
    }
    return null;
  }
}

/**
 * The price an estimate is taken at: per side, the most expensive route of the plan, so a retry
 * on a dearer route never passes a cap.
 */
export function planPrice(routes: readonly PlannedRoute[]): ModelTokenPrice | null {
  if (routes.length === 0) return null;
  return {
    inputPicoUsd: Math.max(...routes.map((route) => route.price.inputPicoUsd)),
    outputPicoUsd: Math.max(...routes.map((route) => route.price.outputPicoUsd)),
  };
}

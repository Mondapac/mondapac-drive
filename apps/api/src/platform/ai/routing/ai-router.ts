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
 * builds the ordered list of routes a call may try: the capability's own route list (Settings >
 * AI), or the Market's model families for the capability's task type, each expanded to its
 * catalogue rows (the region-pinned route first). A row is kept only when it is usable now: the
 * no-retention and no-training check is recorded, it processes data in one of the Market's regions
 * or an admin allowed its route kind outside them, its key is set, and it is not past its
 * retirement day. No row left: the capability is off (R8). Lite: no evaluation gate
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

  /**
   * The routes of a capability in the Market, in the order to try, at most {@link MAX_ATTEMPTS}:
   * the capability's own route list when an admin set one (package 85), else its task type's
   * model families, each expanded to its rows. Only usable rows are kept.
   */
  plan(spec: CapabilitySpec, controls: AiMarketControls): PlannedRoute[] {
    const own = Object.hasOwn(controls.routes, spec.id) ? controls.routes[spec.id]! : [];
    const rows =
      own.length > 0
        ? [...new Set(own)].flatMap((id) => {
            const row = this.catalogue.row(id);
            return row === undefined ? [] : [row];
          })
        : [...new Set(controls.models[spec.task] ?? [])].flatMap((family) =>
            this.#familyRows(family, controls),
          );
    return rows
      .filter((row) => this.rowProblem(row, controls) === null)
      .map((row) => ({ row, price: priceOf(row) }))
      .slice(0, MAX_ATTEMPTS);
  }

  /**
   * A family's rows for a Market's model list: its in-region rows when it has any, else all of
   * them (Hassan 85 M1). A failure of the in-region route never moves the call to the same model
   * outside the region; an admin who wants that names the outside route in the capability's own
   * list.
   */
  #familyRows(family: string, controls: AiMarketControls): RouteRow[] {
    const rows = this.catalogue.routesOf(family);
    const inside = rows.filter((row) => this.inMarketRegion(row, controls));
    return inside.length > 0 ? inside : rows;
  }

  /** Every catalogue row, in catalogue order: the panel's route choices. */
  rows(): readonly RouteRow[] {
    return this.catalogue.rows();
  }

  /** Whether the row processes data in one of the Market's regions. */
  inMarketRegion(row: RouteRow, controls: AiMarketControls): boolean {
    return row.region !== null && controls.residency.regions.includes(row.region);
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
    // Outside the Market's regions only when an admin allowed the route kind there (ADR-0003).
    if (!this.inMarketRegion(row, controls) && !residency.outsideRegion.includes(row.route)) {
      return 'region';
    }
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

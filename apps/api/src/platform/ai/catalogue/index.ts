import { ANTHROPIC_API_ROUTES } from './anthropic';
import { BEDROCK_ROUTES } from './bedrock';
import { RouteCatalogue, type RouteRow } from './route-catalogue';

/** Every checked-in row, one file per provider route. */
export const CHECKED_IN_ROUTES: readonly RouteRow[] = [...ANTHROPIC_API_ROUTES, ...BEDROCK_ROUTES];

/**
 * The model families a Market's settings may name (the panel's "model per task" choices): those
 * of the checked-in catalogue. Pure data, so the settings check may read it.
 */
export const AI_MODEL_FAMILIES: readonly string[] = Object.freeze(
  [...new Set(CHECKED_IN_ROUTES.map((row) => row.family))].sort(),
);

/** The checked-in catalogue. */
export function checkedInCatalogue(rows: readonly RouteRow[] = CHECKED_IN_ROUTES): RouteCatalogue {
  return new RouteCatalogue(rows);
}

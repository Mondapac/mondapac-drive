import { ANTHROPIC_API_ROUTES } from './anthropic';
import { BEDROCK_ROUTES } from './bedrock';
import { GEMINI_ROUTES } from './gemini';
import { OPENAI_ROUTES } from './openai';
import { RouteCatalogue, type RouteRow } from './route-catalogue';

/** Every checked-in row, one file per provider route. */
export const CHECKED_IN_ROUTES: readonly RouteRow[] = [
  ...BEDROCK_ROUTES,
  ...ANTHROPIC_API_ROUTES,
  ...OPENAI_ROUTES,
  ...GEMINI_ROUTES,
];

/** Every checked-in route id: the routes a capability's list in Settings > AI may name. */
export const AI_ROUTE_IDS: readonly string[] = Object.freeze(
  CHECKED_IN_ROUTES.map((row) => row.id),
);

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

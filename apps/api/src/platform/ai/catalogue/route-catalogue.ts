/**
 * The route catalogue (lite copy of the marketplace's ADR-0052 catalogue): one row per model the
 * platform may call, per hosting route. It is code: a row is added, changed or removed only by
 * PR, with the security tester's review, and the check of the route's contract is recorded in the
 * row itself (`dataTerms`). The router reads only these rows; the panel chooses among their
 * families and never types a model id or a price.
 */

/**
 * How a route is reached; each has one adapter in `platform/ai`. The order is the order a
 * Market's model family list expands to (the region-pinned route of a family first).
 */
export const ROUTE_KINDS = ['bedrock-mantle', 'anthropic-api', 'openai-api', 'gemini-api'] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

/** The company that runs the model of each route kind (one server key per route kind). */
export const ROUTE_PROVIDER = {
  'anthropic-api': 'anthropic',
  'bedrock-mantle': 'anthropic',
  'openai-api': 'openai',
  'gemini-api': 'google',
} as const satisfies Record<RouteKind, string>;
export type ModelProviderName = (typeof ROUTE_PROVIDER)[RouteKind];

/**
 * OpenAI's data residency prefixes that process the request in the region, not only store it
 * (`<prefix>.api.openai.com`); a row records one as its region, or null for the global host.
 */
export const OPENAI_PROCESSING_REGIONS = ['au', 'us', 'eu', 'jp', 'in'] as const;

/** The check of a route's contract; absent, the row is not usable. */
export interface DataTermsCheck {
  /** No retention of request or answer, provider logs and abuse-monitoring copies included. */
  readonly noRetention: true;
  readonly noTraining: true;
  /** The day of the check, `YYYY-MM-DD`. */
  readonly checkedOn: string;
  /** Where the evidence is: the contract, the provider setting, the PR that recorded it. */
  readonly reference: string;
  readonly reviewer: string;
}

export interface RouteRow {
  /** `<route>/<model>` ({@link routeIdOf}), unique. */
  readonly id: string;
  readonly provider: ModelProviderName;
  readonly route: RouteKind;
  /** The model, the same on every route (`claude-haiku-5-5`): a Market's list names it. */
  readonly family: string;
  /** The exact model version id sent on this route. */
  readonly model: string;
  /**
   * The processing region the route is pinned to: a cloud region (`ap-southeast-2`) or a
   * provider's residency area (OpenAI `au`). Null: the provider does not pin it (global
   * processing), so the row runs in a Market only when an admin allows that route kind outside
   * the Market's regions (Settings > AI).
   */
  readonly region: string | null;
  /**
   * Where the data is processed, in words, as the panel shows it next to the route (data, not a
   * translation key): `Sydney, Australia`, `Global (mostly United States)`.
   */
  readonly location: string;
  /** The no-retention and no-training check, or null while it is not done. */
  readonly dataTerms: DataTermsCheck | null;
  /** List price in US dollars per million tokens, from the provider's price page. */
  readonly inputUsdPerMTok: number;
  readonly outputUsdPerMTok: number;
  /** The last day the model may be called, `YYYY-MM-DD`, or null when none is announced. */
  readonly retiresOn: string | null;
}

/** The price a row is counted at: pico US dollars per token (1e-12 USD). */
export interface ModelTokenPrice {
  readonly inputPicoUsd: number;
  readonly outputPicoUsd: number;
}

/** US dollars per million tokens is pico US dollars per token times one million. */
export function priceOf(row: RouteRow): ModelTokenPrice {
  return {
    inputPicoUsd: Math.round(row.inputUsdPerMTok * 1_000_000),
    outputPicoUsd: Math.round(row.outputUsdPerMTok * 1_000_000),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** At most 40 characters (`gemini-3.5-flash-lite`). */
export const FAMILY = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/;
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d$/;
/**
 * A Bedrock model id processed in the called region only: the in-region id, or Australia's
 * inference profile. A cross-region profile (`global.`, `apac.`, `us.` …) may process the data
 * outside the region, so it is refused.
 */
const BEDROCK_MODEL = /^(?:au\.)?anthropic\./;

/**
 * A row's id: `<route>/<model>`, or `<route>/<region>/<model>` for an OpenAI residency row (the
 * same model on the global host and on a residency host are two routes).
 */
export function routeIdOf(row: Pick<RouteRow, 'route' | 'model' | 'region'>): string {
  return row.route === 'openai-api' && row.region !== null
    ? `${row.route}/${row.region}/${row.model}`
    : `${row.route}/${row.model}`;
}

/** Why a row is invalid, or null. Checked once, when the catalogue is loaded. */
export function routeRowProblem(row: RouteRow): string | null {
  if (row.id !== routeIdOf(row)) return `${row.id}: the id is ${routeIdOf(row)}`;
  if (!(ROUTE_KINDS as readonly string[]).includes(row.route)) return `${row.id}: unknown route`;
  if (row.provider !== ROUTE_PROVIDER[row.route]) return `${row.id}: wrong provider for the route`;
  if (!FAMILY.test(row.family)) return `${row.id}: the family is lowercase a-z 0-9 . -`;
  if (!MODEL.test(row.model)) return `${row.id}: invalid model id`;
  if (row.route === 'bedrock-mantle' && !BEDROCK_MODEL.test(row.model)) {
    return `${row.id}: a Bedrock model id is "anthropic." or "au.anthropic." (no cross-region profile)`;
  }
  // Anthropic's own API and the Gemini API are one global host each: their rows record none.
  if ((row.route === 'anthropic-api' || row.route === 'gemini-api') && row.region !== null) {
    return `${row.id}: a ${row.route} row records no region`;
  }
  if (row.route === 'bedrock-mantle' && (row.region === null || !REGION.test(row.region))) {
    return `${row.id}: a Bedrock row records its AWS region`;
  }
  if (
    row.route === 'openai-api' &&
    row.region !== null &&
    !(OPENAI_PROCESSING_REGIONS as readonly string[]).includes(row.region)
  ) {
    return `${row.id}: an openai-api region is one of ${OPENAI_PROCESSING_REGIONS.join(', ')}`;
  }
  if (row.location.trim() === '' || row.location.length > 60) {
    return `${row.id}: the location is 1 to 60 characters`;
  }
  for (const price of [row.inputUsdPerMTok, row.outputUsdPerMTok]) {
    if (!Number.isFinite(price) || price <= 0 || price > 1000) {
      return `${row.id}: a price is above 0 and at most 1000 US dollars per million tokens`;
    }
  }
  if (row.retiresOn !== null && !DAY.test(row.retiresOn)) return `${row.id}: retiresOn is a day`;
  const terms = row.dataTerms;
  if (terms !== null) {
    if (terms.noRetention !== true || terms.noTraining !== true) {
      return `${row.id}: a recorded check is no retention and no training`;
    }
    if (!DAY.test(terms.checkedOn)) return `${row.id}: checkedOn is a day`;
    if (terms.reference.trim() === '' || terms.reviewer.trim() === '') {
      return `${row.id}: a check names its reference and reviewer`;
    }
  }
  return null;
}

/** The checked-in rows, read-only and validated; the router's only source of routes. */
export class RouteCatalogue {
  readonly #rows: readonly RouteRow[];

  constructor(rows: readonly RouteRow[]) {
    const ids = new Set<string>();
    for (const row of rows) {
      const problem = routeRowProblem(row);
      if (problem !== null) throw new Error(`AI route catalogue: ${problem}`);
      if (ids.has(row.id)) throw new Error(`AI route catalogue: ${row.id} is listed twice`);
      ids.add(row.id);
    }
    this.#rows = Object.freeze(rows.map((row) => Object.freeze({ ...row })));
  }

  rows(): readonly RouteRow[] {
    return this.#rows;
  }

  /** Every model family of the catalogue, sorted: the panel's choices. */
  families(): string[] {
    return [...new Set(this.#rows.map((row) => row.family))].sort();
  }

  /** The row of an id, or undefined. */
  row(id: string): RouteRow | undefined {
    return this.#rows.find((row) => row.id === id);
  }

  /** The rows of a family, in route order: the region-pinned route first. */
  routesOf(family: string): RouteRow[] {
    return this.#rows
      .filter((row) => row.family === family)
      .sort((a, b) => ROUTE_KINDS.indexOf(a.route) - ROUTE_KINDS.indexOf(b.route));
  }
}

/** Nest token of the {@link RouteCatalogue}; tests bind one with verified rows. */
export const AI_ROUTE_CATALOGUE = Symbol('AI_ROUTE_CATALOGUE');

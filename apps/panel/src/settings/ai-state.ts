import { displayOf, valueOf } from './units.ts';

// Settings > AI (handoff 84, package 85): the editor's state for the structured leaves of the `ai`
// section: each capability's switch, day cap and routes to try in order, the models of the task
// type, and the route kinds allowed to process data outside the Market's regions; and the API
// values back. The emergency stop and the Market's caps are plain fields (pages.ts).

/** The capabilities Drive registers; a switch the API lists for another id is kept as it is. */
export const AI_CAPABILITIES = [
  'reporting.ops-summary',
  'delivery.delay-explanation',
  'assistant.delivery-summary',
  'assistant.reply-draft',
] as const;

/** The route kinds of the approved catalogue, in the order the panel lists them. */
export const AI_ROUTE_KINDS = [
  'bedrock-mantle',
  'anthropic-api',
  'openai-api',
  'gemini-api',
] as const;

export const AI_PATHS = {
  capabilities: 'ai.capabilities',
  capabilityDay: 'ai.caps.capabilityDayMicroUsd',
  models: 'ai.models.write',
  outside: 'ai.outsideRegion',
  routes: 'ai.routes',
} as const;

/** The most model families, or routes of one capability, tried in order (the API's limit). */
export const MAX_AI_MODELS = 3;

export interface AiState {
  /** Each capability's switch. */
  readonly on: Readonly<Record<string, boolean>>;
  /** Each capability's day cap as dollar text. */
  readonly day: Readonly<Record<string, string>>;
  /** The models to try, in order; '' is an empty slot. */
  readonly models: readonly string[];
  /** Each capability's routes to try, in order, {@link MAX_AI_MODELS} slots; '' is empty. */
  readonly routes: Readonly<Record<string, readonly string[]>>;
  /** Each route kind: allowed to process data outside the Market's regions. */
  readonly outside: Readonly<Record<string, boolean>>;
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const slots = (list: readonly string[]): string[] =>
  Array.from({ length: MAX_AI_MODELS }, (_, index) => list[index] ?? '');

/** The state from the leaves (`get(path)` is a leaf's value or default). */
export function aiFrom(get: (path: string) => unknown): AiState {
  const switches = record(get(AI_PATHS.capabilities));
  const caps = record(get(AI_PATHS.capabilityDay));
  const routes = record(get(AI_PATHS.routes));
  const ids = [
    ...new Set([
      ...AI_CAPABILITIES,
      ...Object.keys(switches),
      ...Object.keys(caps),
      ...Object.keys(routes),
    ]),
  ];
  const outside = strings(get(AI_PATHS.outside));
  return {
    on: Object.fromEntries(ids.map((id) => [id, switches[id] === true])),
    day: Object.fromEntries(
      ids.map((id) => [id, displayOf('usd', caps[id] ?? 0, 'USD') as string]),
    ),
    models: slots(strings(get(AI_PATHS.models))),
    routes: Object.fromEntries(ids.map((id) => [id, slots(strings(routes[id]))])),
    outside: Object.fromEntries(
      [...new Set([...AI_ROUTE_KINDS, ...outside])].map((kind) => [kind, outside.includes(kind)]),
    ),
  };
}

const filled = (list: readonly string[]) => list.filter((item) => item !== '');

/**
 * The API value of one leaf, or undefined when the state does not make one (a cap that is not an
 * amount, or the same model or route twice). A switch that is off, a cap of 0 and a capability
 * without routes are left out: the API reads each as nothing.
 */
export function aiValue(state: AiState, path: string): unknown {
  switch (path) {
    case AI_PATHS.capabilities:
      return Object.fromEntries(Object.entries(state.on).filter(([, on]) => on));
    case AI_PATHS.capabilityDay: {
      const caps: Record<string, number> = {};
      for (const [id, text] of Object.entries(state.day)) {
        const value = valueOf('usd', text, 'USD');
        if (typeof value !== 'number') return undefined;
        if (value > 0) caps[id] = value;
      }
      return caps;
    }
    case AI_PATHS.models: {
      const models = filled(state.models);
      return new Set(models).size === models.length ? models : undefined;
    }
    case AI_PATHS.routes: {
      const routes: Record<string, string[]> = {};
      for (const [id, list] of Object.entries(state.routes)) {
        const chosen = filled(list);
        if (new Set(chosen).size !== chosen.length) return undefined;
        if (chosen.length > 0) routes[id] = chosen;
      }
      return routes;
    }
    case AI_PATHS.outside:
      return Object.entries(state.outside)
        .filter(([, allowed]) => allowed)
        .map(([kind]) => kind);
    default:
      return undefined;
  }
}

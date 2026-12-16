import { displayOf, valueOf } from './units.ts';

// Settings > AI (handoff 84): the editor's state for the structured leaves of the `ai` section,
// each capability's switch and day cap and the models to try, and the API values back. The
// emergency stop and the Market's caps are plain fields (pages.ts).

/** The capabilities Drive registers; a switch the API lists for another id is kept as it is. */
export const AI_CAPABILITIES = ['reporting.ops-summary', 'delivery.delay-explanation'] as const;

export const AI_PATHS = {
  capabilities: 'ai.capabilities',
  capabilityDay: 'ai.caps.capabilityDayMicroUsd',
  models: 'ai.models.write',
} as const;

/** The most model families a Market tries in order (the API's limit). */
export const MAX_AI_MODELS = 3;

export interface AiState {
  /** Each capability's switch. */
  readonly on: Readonly<Record<string, boolean>>;
  /** Each capability's day cap as dollar text. */
  readonly day: Readonly<Record<string, string>>;
  /** The models to try, in order; '' is an empty slot. */
  readonly models: readonly string[];
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The state from the leaves (`get(path)` is a leaf's value or default). */
export function aiFrom(get: (path: string) => unknown): AiState {
  const switches = record(get(AI_PATHS.capabilities));
  const caps = record(get(AI_PATHS.capabilityDay));
  const ids = [...new Set([...AI_CAPABILITIES, ...Object.keys(switches), ...Object.keys(caps)])];
  const listed = get(AI_PATHS.models);
  const models = Array.isArray(listed)
    ? listed.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    on: Object.fromEntries(ids.map((id) => [id, switches[id] === true])),
    day: Object.fromEntries(
      ids.map((id) => [id, displayOf('usd', caps[id] ?? 0, 'USD') as string]),
    ),
    models: Array.from({ length: MAX_AI_MODELS }, (_, index) => models[index] ?? ''),
  };
}

/**
 * The API value of one leaf, or undefined when the state does not make one (a cap that is not an
 * amount, or the same model twice). A switch that is off and a cap of 0 are left out: the API
 * reads both as nothing.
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
      const models = state.models.filter((model) => model !== '');
      return new Set(models).size === models.length ? models : undefined;
    }
    default:
      return undefined;
  }
}

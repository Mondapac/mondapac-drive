/**
 * The provider-neutral shape of one model call (ADR-0002 of Drive; lite copy of the
 * marketplace's). Only `platform/ai` sees a provider's own format. Drive sends text only: no
 * tools, no files, no streaming.
 */

export interface ModelMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface ModelRequest {
  /** The capability's fixed instructions; never user or record data. */
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens: number;
}

/** Tokens the provider counted for one call; cache reads and writes are counted as input. */
export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Why the model stopped: done, cut off, refused, or anything else. */
export type ModelStop = 'end' | 'max-tokens' | 'refusal' | 'other';

export interface ModelTurn {
  /** The answer's text blocks, joined. */
  readonly text: string;
  readonly stop: ModelStop;
  readonly usage: ModelUsage;
}

/**
 * What a provider adapter needs for one call; built by the gateway from the route catalogue row
 * (route, model, region) and the server key of that route.
 */
export interface ModelCredentials {
  readonly apiKey: string;
  readonly model: string;
  /** The catalogue row's route kind (`anthropic-api`, `bedrock-mantle`, `openai-api`, `gemini-api`). */
  readonly route: string;
  /** The catalogue row's processing region; a regional route is called there only. */
  readonly region: string | null;
}

/**
 * How a call failed, as far as the router needs to know: it moves to the next route on
 * `rate-limited`, `server`, `network` and `route` (401, 403, 404), never on `client` (400, 413,
 * 422: the same model on another route would refuse it too).
 */
export type ProviderFailure = 'rate-limited' | 'server' | 'network' | 'route' | 'client';

/** The error an adapter throws; it carries the kind only, never provider text. */
export class ModelProviderError extends Error {
  constructor(readonly kind: ProviderFailure) {
    super(`model provider failed: ${kind}`);
    this.name = 'ModelProviderError';
  }
}

/**
 * One provider's API (an adapter in `platform/ai`). It throws on any failure, a
 * {@link ModelProviderError} when it knows the kind; any other error counts as `network`.
 */
export interface ModelProvider {
  call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn>;
}

/** The request as characters for counting. */
export function countableText(request: ModelRequest): number {
  return request.system.length + request.messages.reduce((sum, m) => sum + m.text.length + 16, 0);
}

/** Nest token of the {@link ModelProvider}; tests bind a fake, so CI never calls a model. */
export const MODEL_PROVIDER = Symbol('MODEL_PROVIDER');

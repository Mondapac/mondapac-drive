import {
  ModelProviderError,
  type ModelCredentials,
  type ModelProvider,
  type ModelRequest,
  type ModelStop,
  type ModelTurn,
} from './model-provider';

const API_VERSION = '2023-06-01';
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d$/;

/**
 * Where a route's Messages API is and how its key is sent. `anthropic-api` is Anthropic's own API
 * (`x-api-key`); `bedrock-mantle` is Amazon Bedrock's Messages API endpoint in the row's region,
 * with a Bedrock API key as a bearer token. The region comes from the checked-in catalogue row and
 * is checked again here, so no other host is reached.
 */
function targetOf(credentials: ModelCredentials): { url: string; auth: Record<string, string> } {
  switch (credentials.route) {
    case 'anthropic-api':
      return {
        url: 'https://api.anthropic.com/v1/messages',
        auth: { 'x-api-key': credentials.apiKey },
      };
    case 'bedrock-mantle': {
      const region = credentials.region;
      if (region === null || !REGION.test(region)) throw new ModelProviderError('client');
      return {
        url: `https://bedrock-mantle.${region}.api.aws/anthropic/v1/messages`,
        auth: { authorization: `Bearer ${credentials.apiKey}` },
      };
    }
    default:
      throw new ModelProviderError('client');
  }
}

/** The answers that say the request itself cannot be taken, on any route. */
const REQUEST_REFUSED = new Set([400, 413, 422]);

/** 429 a rate limit, 5xx a server error, 400/413/422 the request, anything else the route. */
function failureOf(status: number): ModelProviderError {
  if (status === 429) return new ModelProviderError('rate-limited');
  if (status >= 500) return new ModelProviderError('server');
  if (REQUEST_REFUSED.has(status)) return new ModelProviderError('client');
  return new ModelProviderError('route');
}

/** The fetch this adapter uses; tests pass their own, so nothing leaves the process. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const STOPS: Readonly<Record<string, ModelStop>> = {
  end_turn: 'end',
  stop_sequence: 'end',
  max_tokens: 'max-tokens',
  refusal: 'refusal',
};

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

/**
 * The provider adapter for the Anthropic Messages API over plain HTTPS (no SDK, so no provider
 * package enters the dependency tree), on Anthropic's own API and Amazon Bedrock's Messages API
 * endpoint. Text only, no tools, not streamed. A redirect is never followed (it would resend the
 * key and the data to another host). Any answer that is not a 200 with the expected shape throws a
 * {@link ModelProviderError}, with no provider text in the error.
 */
export class AnthropicMessagesProvider implements ModelProvider {
  constructor(private readonly fetchFn: Fetch = (url, init) => fetch(url, init)) {}

  async call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn> {
    const target = targetOf(credentials);
    let response: Response;
    try {
      response = await this.fetchFn(target.url, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          ...target.auth,
          'anthropic-version': API_VERSION,
        },
        body: JSON.stringify({
          model: credentials.model,
          max_tokens: request.maxOutputTokens,
          // No prompt caching: the prompts are short, and a cache write is priced above input.
          system: [{ type: 'text', text: request.system }],
          messages: request.messages.map((message) => ({
            role: message.role,
            content: [{ type: 'text', text: message.text }],
          })),
        }),
      });
    } catch (error) {
      // A cut by the signal is the gateway's timeout; anything else did not reach the provider.
      if (signal.aborted) throw error;
      throw new ModelProviderError('network');
    }
    // The body of a failure is not read: it may echo the request.
    if (response.status !== 200) throw failureOf(response.status);
    let body: { content?: unknown; stop_reason?: unknown; usage?: Record<string, unknown> };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      throw new ModelProviderError('server');
    }
    if (!Array.isArray(body.content)) throw new ModelProviderError('server');
    const text = (body.content as Record<string, unknown>[])
      .filter((raw) => raw.type === 'text' && typeof raw.text === 'string')
      .map((raw) => raw.text as string)
      .join('');
    const usage = body.usage ?? {};
    return {
      text,
      stop: STOPS[String(body.stop_reason)] ?? 'other',
      usage: {
        inputTokens:
          count(usage.input_tokens) +
          count(usage.cache_creation_input_tokens) +
          count(usage.cache_read_input_tokens),
        outputTokens: count(usage.output_tokens),
      },
    };
  }
}

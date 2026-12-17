import {
  ModelProviderError,
  type ModelCredentials,
  type ModelProvider,
  type ModelRequest,
  type ModelStop,
  type ModelTurn,
} from './model-provider';
import { OPENAI_PROCESSING_REGIONS } from './catalogue/route-catalogue';
import { count, defaultFetch, postJson, recordOf, type Fetch } from './provider-http';

/**
 * The host of an `openai-api` row: the global host, or the data residency host of the row's
 * region (`au.api.openai.com`, processed in Australia). The region comes from the checked-in
 * catalogue and is checked again here, so no other host is reached.
 */
function urlOf(credentials: ModelCredentials): string {
  if (credentials.route !== 'openai-api') throw new ModelProviderError('client');
  const region = credentials.region;
  if (region === null) return 'https://api.openai.com/v1/chat/completions';
  if (!(OPENAI_PROCESSING_REGIONS as readonly string[]).includes(region)) {
    throw new ModelProviderError('client');
  }
  return `https://${region}.api.openai.com/v1/chat/completions`;
}

const STOPS: Readonly<Record<string, ModelStop>> = {
  stop: 'end',
  length: 'max-tokens',
  content_filter: 'refusal',
};

/**
 * The provider adapter for OpenAI's Chat Completions API over plain HTTPS (package 85): text
 * only, no tools, not streamed, `store: false` so OpenAI keeps no completion for its dashboard.
 * The capability's fixed instructions go as the `developer` message. A refusal (the `refusal`
 * field, or a content filter stop) comes back as a `refusal` stop with no text. Output tokens
 * include reasoning tokens (both are billed as output).
 */
export class OpenAiChatProvider implements ModelProvider {
  constructor(private readonly fetchFn: Fetch = defaultFetch) {}

  async call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn> {
    const body = await postJson(
      this.fetchFn,
      urlOf(credentials),
      { authorization: `Bearer ${credentials.apiKey}` },
      {
        model: credentials.model,
        max_completion_tokens: request.maxOutputTokens,
        store: false,
        messages: [
          { role: 'developer', content: request.system },
          ...request.messages.map((message) => ({ role: message.role, content: message.text })),
        ],
      },
      signal,
    );
    if (!Array.isArray(body.choices) || body.choices.length === 0) {
      throw new ModelProviderError('server');
    }
    const choice = recordOf(body.choices[0]);
    const message = recordOf(choice.message);
    const refused = typeof message.refusal === 'string' && message.refusal !== '';
    const usage = recordOf(body.usage);
    return {
      text: refused ? '' : typeof message.content === 'string' ? message.content : '',
      stop: refused ? 'refusal' : (STOPS[String(choice.finish_reason)] ?? 'other'),
      usage: {
        inputTokens: count(usage.prompt_tokens),
        outputTokens: count(usage.completion_tokens),
      },
    };
  }
}

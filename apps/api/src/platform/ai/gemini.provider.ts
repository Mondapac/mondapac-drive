import {
  ModelProviderError,
  type ModelCredentials,
  type ModelProvider,
  type ModelRequest,
  type ModelStop,
  type ModelTurn,
} from './model-provider';
import { count, defaultFetch, postJson, recordOf, type Fetch } from './provider-http';

const MODEL = /^[a-z0-9][a-z0-9.-]{0,79}$/;

const STOPS: Readonly<Record<string, ModelStop>> = {
  STOP: 'end',
  MAX_TOKENS: 'max-tokens',
  SAFETY: 'refusal',
  PROHIBITED_CONTENT: 'refusal',
  BLOCKLIST: 'refusal',
  SPII: 'refusal',
  RECITATION: 'refusal',
};

/**
 * The provider adapter for Google's Gemini API `generateContent` over plain HTTPS (package 85):
 * text only, no tools, not streamed, the key in the `x-goog-api-key` header (never in the URL, so
 * it is never logged with it). The model id is checked against a strict pattern before it goes
 * into the path. A blocked prompt or a safety stop comes back as a `refusal` stop with no text.
 * Thinking tokens are billed as output, so they are counted as output.
 */
export class GeminiProvider implements ModelProvider {
  constructor(private readonly fetchFn: Fetch = defaultFetch) {}

  async call(
    credentials: ModelCredentials,
    request: ModelRequest,
    signal: AbortSignal,
  ): Promise<ModelTurn> {
    if (credentials.route !== 'gemini-api' || !MODEL.test(credentials.model)) {
      throw new ModelProviderError('client');
    }
    const body = await postJson(
      this.fetchFn,
      `https://generativelanguage.googleapis.com/v1beta/models/${credentials.model}:generateContent`,
      { 'x-goog-api-key': credentials.apiKey },
      {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: request.messages.map((message) => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: message.text }],
        })),
        // Thinking at its lowest level (Hassan 85 M2): short answers, and less output billed.
        generationConfig: {
          maxOutputTokens: request.maxOutputTokens,
          thinkingConfig: { thinkingLevel: 'low' },
        },
      },
      signal,
    );
    const usageRecord = recordOf(body.usageMetadata);
    const usage = {
      inputTokens: count(usageRecord.promptTokenCount),
      outputTokens: count(usageRecord.candidatesTokenCount) + count(usageRecord.thoughtsTokenCount),
    };
    if (recordOf(body.promptFeedback).blockReason !== undefined) {
      return { text: '', stop: 'refusal', usage };
    }
    if (!Array.isArray(body.candidates) || body.candidates.length === 0) {
      throw new ModelProviderError('server');
    }
    const candidate = recordOf(body.candidates[0]);
    const parts = recordOf(candidate.content).parts;
    const text = Array.isArray(parts)
      ? parts
          .map(recordOf)
          .filter((part) => typeof part.text === 'string' && part.thought !== true)
          .map((part) => part.text as string)
          .join('')
      : '';
    const stop = STOPS[String(candidate.finishReason)] ?? 'other';
    return { text: stop === 'refusal' ? '' : text, stop, usage };
  }
}

import { GeminiProvider } from './gemini.provider';
import { ModelProviderError, type ModelCredentials, type ModelRequest } from './model-provider';
import type { Fetch } from './provider-http';

const REQUEST: ModelRequest = {
  system: 'Summarise.',
  messages: [
    { role: 'user', text: '{"booked":12}' },
    { role: 'assistant', text: 'Noted.' },
    { role: 'user', text: 'Why?' },
  ],
  maxOutputTokens: 300,
};

const credentials: ModelCredentials = {
  apiKey: 'gemini-key',
  model: 'gemini-3.8-flash',
  route: 'gemini-api',
  region: null,
};

function answering(status: number, body: unknown = {}) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn: Fetch = (url, init) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { seen, provider: new GeminiProvider(fetchFn) };
}

const ok = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [{ text: 'thinking', thought: true }, { text: 'Two late.' }],
      },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20, thoughtsTokenCount: 10 },
};

const failureOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ModelProviderError ? error.kind : 'other';
  }
  return 'none';
};

describe('GeminiProvider', () => {
  it('calls generateContent with the key in a header, never in the URL, and counts thinking as output', async () => {
    const { seen, provider } = answering(200, ok);
    const turn = await provider.call(credentials, REQUEST, new AbortController().signal);
    expect(turn).toEqual({
      text: 'Two late.',
      stop: 'end',
      usage: { inputTokens: 80, outputTokens: 30 },
    });
    expect(seen[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    );
    expect(seen[0]!.url).not.toContain('gemini-key');
    expect((seen[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-key');
    expect(seen[0]!.init.redirect).toBe('error');
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({
      systemInstruction: { parts: [{ text: 'Summarise.' }] },
      contents: [
        { role: 'user', parts: [{ text: '{"booked":12}' }] },
        { role: 'model', parts: [{ text: 'Noted.' }] },
        { role: 'user', parts: [{ text: 'Why?' }] },
      ],
      generationConfig: { maxOutputTokens: 300, thinkingConfig: { thinkingLevel: 'low' } },
    });
  });

  it('refuses a model id that would change the path, calling nothing', async () => {
    const { seen, provider } = answering(200, ok);
    expect(
      await failureOf(() =>
        provider.call(
          { ...credentials, model: '../files?x=1' },
          REQUEST,
          new AbortController().signal,
        ),
      ),
    ).toBe('client');
    expect(seen).toHaveLength(0);
  });

  it('answers a blocked prompt and a safety stop as a refusal with no text', async () => {
    const blocked = answering(200, {
      promptFeedback: { blockReason: 'SAFETY' },
      usageMetadata: { promptTokenCount: 7 },
    });
    expect(await blocked.provider.call(credentials, REQUEST, new AbortController().signal)).toEqual(
      {
        text: '',
        stop: 'refusal',
        usage: { inputTokens: 7, outputTokens: 0 },
      },
    );
    const safety = answering(200, {
      ...ok,
      candidates: [{ ...ok.candidates[0], finishReason: 'SAFETY' }],
    });
    const turn = await safety.provider.call(credentials, REQUEST, new AbortController().signal);
    expect([turn.text, turn.stop]).toEqual(['', 'refusal']);
  });

  it('maps statuses and a body without candidates to failure kinds', async () => {
    const signal = new AbortController().signal;
    for (const [status, kind] of [
      [429, 'rate-limited'],
      [503, 'server'],
      [400, 'client'],
      [403, 'route'],
    ] as const) {
      const { provider } = answering(status);
      expect(await failureOf(() => provider.call(credentials, REQUEST, signal))).toBe(kind);
    }
    const { provider } = answering(200, { candidates: [] });
    expect(await failureOf(() => provider.call(credentials, REQUEST, signal))).toBe('server');
  });
});

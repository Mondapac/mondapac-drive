import { ModelProviderError, type ModelCredentials, type ModelRequest } from './model-provider';
import { OpenAiChatProvider } from './openai-chat.provider';
import type { Fetch } from './provider-http';

const REQUEST: ModelRequest = {
  system: 'Summarise.',
  messages: [{ role: 'user', text: '{"booked":12}' }],
  maxOutputTokens: 300,
};

const credentials = (region: string | null): ModelCredentials => ({
  apiKey: 'openai-key',
  model: 'gpt-6-luna',
  route: 'openai-api',
  region,
});

function answering(status: number, body: unknown = {}) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn: Fetch = (url, init) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { seen, provider: new OpenAiChatProvider(fetchFn) };
}

const ok = {
  choices: [{ message: { role: 'assistant', content: 'Two late.' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 90, completion_tokens: 25 },
};

const failureOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ModelProviderError ? error.kind : 'other';
  }
  return 'none';
};

describe('OpenAiChatProvider', () => {
  it('calls the Australian residency host for an au row, bearer key, store off, no redirect', async () => {
    const { seen, provider } = answering(200, ok);
    const turn = await provider.call(credentials('au'), REQUEST, new AbortController().signal);
    expect(turn).toEqual({
      text: 'Two late.',
      stop: 'end',
      usage: { inputTokens: 90, outputTokens: 25 },
    });
    expect(seen[0]!.url).toBe('https://au.api.openai.com/v1/chat/completions');
    expect(seen[0]!.init.redirect).toBe('error');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer openai-key',
    );
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({
      model: 'gpt-6-luna',
      max_completion_tokens: 300,
      store: false,
      messages: [
        { role: 'developer', content: 'Summarise.' },
        { role: 'user', content: '{"booked":12}' },
      ],
    });
  });

  it('calls the global host for a row with no region', async () => {
    const { seen, provider } = answering(200, ok);
    await provider.call(credentials(null), REQUEST, new AbortController().signal);
    expect(seen[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('refuses a region outside the processing list and another route kind, calling nothing', async () => {
    const { seen, provider } = answering(200, ok);
    const signal = new AbortController().signal;
    expect(
      await failureOf(() => provider.call(credentials('evil.example/x'), REQUEST, signal)),
    ).toBe('client');
    expect(
      await failureOf(() =>
        provider.call({ ...credentials(null), route: 'gemini-api' }, REQUEST, signal),
      ),
    ).toBe('client');
    expect(seen).toHaveLength(0);
  });

  it('answers a refusal and a length stop as such', async () => {
    const refused = answering(200, {
      choices: [{ message: { content: null, refusal: 'No.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    });
    expect(
      await refused.provider.call(credentials(null), REQUEST, new AbortController().signal),
    ).toEqual({ text: '', stop: 'refusal', usage: { inputTokens: 5, outputTokens: 2 } });
    const cut = answering(200, { ...ok, choices: [{ ...ok.choices[0], finish_reason: 'length' }] });
    expect(
      (await cut.provider.call(credentials(null), REQUEST, new AbortController().signal)).stop,
    ).toBe('max-tokens');
  });

  it('maps statuses and a bad body to failure kinds, never with provider text', async () => {
    const signal = new AbortController().signal;
    for (const [status, kind] of [
      [429, 'rate-limited'],
      [500, 'server'],
      [400, 'client'],
      [401, 'route'],
    ] as const) {
      const { provider } = answering(status, { error: { message: 'echo of the request' } });
      expect(await failureOf(() => provider.call(credentials(null), REQUEST, signal))).toBe(kind);
    }
    const { provider } = answering(200, { choices: [] });
    expect(await failureOf(() => provider.call(credentials(null), REQUEST, signal))).toBe('server');
  });
});

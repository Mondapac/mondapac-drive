import { AnthropicMessagesProvider, type Fetch } from './anthropic-messages.provider';
import { ModelProviderError, type ModelCredentials, type ModelRequest } from './model-provider';

const REQUEST: ModelRequest = {
  system: 'Summarise.',
  messages: [{ role: 'user', text: '{"booked":12}' }],
  maxOutputTokens: 300,
};

const bedrock: ModelCredentials = {
  apiKey: 'bedrock-key',
  model: 'anthropic.claude-haiku-5-5',
  route: 'bedrock-mantle',
  region: 'ap-southeast-2',
};
const direct: ModelCredentials = {
  apiKey: 'anthropic-key',
  model: 'claude-haiku-5-5',
  route: 'anthropic-api',
  region: null,
};

function answering(status: number, body: unknown = {}) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn: Fetch = (url, init) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { seen, provider: new AnthropicMessagesProvider(fetchFn) };
}

const ok = {
  content: [
    { type: 'text', text: 'Two late, ' },
    { type: 'text', text: 'one failed.' },
  ],
  stop_reason: 'end_turn',
  usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 30 },
};

const failureOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ModelProviderError ? error.kind : 'other';
  }
  return 'none';
};

describe('AnthropicMessagesProvider', () => {
  it('calls Bedrock in the row region with a bearer key, no redirect, text only', async () => {
    const { seen, provider } = answering(200, ok);
    const turn = await provider.call(bedrock, REQUEST, new AbortController().signal);

    expect(turn).toEqual({
      text: 'Two late, one failed.',
      stop: 'end',
      usage: { inputTokens: 120, outputTokens: 30 },
    });
    expect(seen[0]!.url).toBe(
      'https://bedrock-mantle.ap-southeast-2.api.aws/anthropic/v1/messages',
    );
    expect(seen[0]!.init.redirect).toBe('error');
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer bedrock-key');
    expect(headers['x-api-key']).toBeUndefined();
    const body = JSON.parse(seen[0]!.init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'anthropic.claude-haiku-5-5', max_tokens: 300 });
    expect(body.tools).toBeUndefined();
    expect(body.stream).toBeUndefined();
  });

  it("calls Anthropic's API with x-api-key", async () => {
    const { seen, provider } = answering(200, ok);
    await provider.call(direct, REQUEST, new AbortController().signal);
    expect(seen[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect((seen[0]!.init.headers as Record<string, string>)['x-api-key']).toBe('anthropic-key');
  });

  it('refuses a Bedrock region that is not a region, so no other host is reached', async () => {
    const { seen, provider } = answering(200, ok);
    const signal = new AbortController().signal;
    for (const region of ['evil.example.com/x', 'ap-southeast-2.evil', null]) {
      expect(await failureOf(() => provider.call({ ...bedrock, region }, REQUEST, signal))).toBe(
        'client',
      );
    }
    expect(seen).toHaveLength(0);
  });

  it.each([
    [429, 'rate-limited'],
    [500, 'server'],
    [529, 'server'],
    [400, 'client'],
    [413, 'client'],
    [401, 'route'],
    [403, 'route'],
  ])('maps HTTP %i to %s, never with provider text', async (status, kind) => {
    const { provider } = answering(status, { error: { message: 'echo of the secret request' } });
    expect(
      await failureOf(() => provider.call(bedrock, REQUEST, new AbortController().signal)),
    ).toBe(kind);
  });

  it('treats a network failure as network and a body without content as server', async () => {
    const network = new AnthropicMessagesProvider(() =>
      Promise.reject(new TypeError('fetch failed')),
    );
    expect(
      await failureOf(() => network.call(bedrock, REQUEST, new AbortController().signal)),
    ).toBe('network');
    const { provider } = answering(200, { nothing: true });
    expect(
      await failureOf(() => provider.call(bedrock, REQUEST, new AbortController().signal)),
    ).toBe('server');
  });
});

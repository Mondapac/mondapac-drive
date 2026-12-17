import { ModelProviderError, type ModelProvider, type ModelRequest } from './model-provider';
import { RouteModelProvider } from './route-model-provider';

const REQUEST: ModelRequest = {
  system: 's',
  messages: [{ role: 'user', text: 'x' }],
  maxOutputTokens: 10,
};

const named = (name: string): ModelProvider => ({
  call: () =>
    Promise.resolve({ text: name, stop: 'end', usage: { inputTokens: 1, outputTokens: 1 } }),
});

describe('RouteModelProvider', () => {
  const provider = new RouteModelProvider({
    'anthropic-api': named('anthropic'),
    'bedrock-mantle': named('anthropic'),
    'openai-api': named('openai'),
    'gemini-api': named('gemini'),
  });
  const call = (route: string) =>
    provider.call(
      { apiKey: 'k', model: 'm', route, region: null },
      REQUEST,
      new AbortController().signal,
    );

  it("hands a call to the adapter of the row's route kind", async () => {
    expect((await call('openai-api')).text).toBe('openai');
    expect((await call('gemini-api')).text).toBe('gemini');
    expect((await call('bedrock-mantle')).text).toBe('anthropic');
  });

  it('refuses an unknown route kind, an inherited name included', async () => {
    await expect(call('toString')).rejects.toEqual(new ModelProviderError('client'));
    await expect(call('other-api')).rejects.toEqual(new ModelProviderError('client'));
  });
});

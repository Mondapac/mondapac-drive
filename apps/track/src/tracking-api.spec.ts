import { describe, expect, it, vi } from 'vitest';
import { parseTrackConfig } from './config.ts';
import { fetchView, relayStream } from './tracking-api.ts';
import { TEST_MARKETS } from './test-markets.ts';

const TOKEN = 'A'.repeat(43);
const SECRET = Buffer.alloc(32, 7).toString('base64');

describe.each(TEST_MARKETS)('the API calls in market $code', ({ code, supportPhone }) => {
  const config = parseTrackConfig({
    API_BASE_URL: 'http://api.internal:3000',
    TRACK_HOSTS: `https://track.example=${code}`,
    TRACK_TIME_ZONE: 'UTC',
    BFF_CLIENT_ADDRESS_KEY_ID: 'track-1',
    BFF_CLIENT_ADDRESS_SECRET: SECRET,
  });
  const host = config.hosts[0]!;
  const incoming = new Headers({
    'x-drive-client-address': '203.0.113.7',
    cookie: 'session=secret',
    authorization: 'Bearer secret',
    'x-client-address': 'forged',
  });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('asks for the link with the Market and the signed address, and nothing of the browser', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(json(200, { phase: 'awaiting_courier', supportPhone })),
    );
    const answer = await fetchView(config, host, incoming, TOKEN, fetchImpl);
    expect(answer).toEqual({ kind: 'ok', view: { phase: 'awaiting_courier', supportPhone } });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.internal:3000/tracking/links/${TOKEN}`);
    const sent = new Headers(init?.headers);
    expect(sent.get('x-market-id')).toBe(code);
    expect(sent.get('x-client-address')).toMatch(/^v1;k=track-1;t=\d+;a=203\.0\.113\.7;s=/);
    expect(sent.has('cookie')).toBe(false);
    expect(sent.has('authorization')).toBe(false);
  });

  it.each([404, 410])('answers one "unavailable" for %i', async (status) => {
    const fetchImpl = () => Promise.resolve(json(status, { code: 'tracking.link-expired' }));
    await expect(fetchView(config, host, incoming, TOKEN, fetchImpl)).resolves.toEqual({
      kind: 'unavailable',
    });
  });

  it('never calls the API for a malformed token', async () => {
    const fetchImpl = vi.fn();
    await expect(fetchView(config, host, incoming, '../x', fetchImpl)).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(
      (await relayStream(config, host, incoming, 'short', new AbortController().signal, fetchImpl))
        .status,
    ).toBe(200);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers an error for a throttle, a failure or a body that is not a view', async () => {
    for (const response of [json(429, {}), json(503, {}), json(200, { phase: 'x' })]) {
      await expect(
        fetchView(config, host, incoming, TOKEN, () => Promise.resolve(response)),
      ).resolves.toEqual({ kind: 'error' });
    }
    await expect(
      fetchView(config, host, incoming, TOKEN, () => Promise.reject(new Error('down'))),
    ).resolves.toEqual({ kind: 'error' });
  });

  it('relays the live channel unbuffered, and turns a refusal into one end event without its code', async () => {
    const live = new Response('event: view\ndata: {}\n\n', { status: 200 });
    const relayed = await relayStream(
      config,
      host,
      incoming,
      TOKEN,
      new AbortController().signal,
      () => Promise.resolve(live),
    );
    expect(relayed.headers.get('content-type')).toContain('text/event-stream');
    expect(relayed.headers.get('x-accel-buffering')).toBe('no');
    expect(await relayed.text()).toBe('event: view\ndata: {}\n\n');

    const gone = await relayStream(
      config,
      host,
      incoming,
      TOKEN,
      new AbortController().signal,
      () => Promise.resolve(json(410, { code: 'tracking.link-expired' })),
    );
    const body = await gone.text();
    expect(body).toContain('event: end');
    expect(body).not.toContain('tracking.');

    const throttled = await relayStream(
      config,
      host,
      incoming,
      TOKEN,
      new AbortController().signal,
      () => Promise.resolve(json(429, {})),
    );
    expect(throttled.status).toBe(429);
  });
});

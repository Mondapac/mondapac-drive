import { describe, expect, it, vi } from 'vitest';
import { isSameOrigin, MAX_BODY_BYTES, relayChat, type ChatAction } from './chat-api.ts';
import { parseTrackConfig } from './config.ts';
import { TEST_MARKETS } from './test-markets.ts';

const TOKEN = 'A'.repeat(43);
const SECRET = Buffer.alloc(32, 7).toString('base64');
const message = {
  id: 'm1',
  channel: 'recipient',
  author: 'recipient',
  body: 'Hi',
  createdAt: '2026-12-06T01:00:00.000Z',
  mine: true,
};

describe.each(TEST_MARKETS)('the chat relay in market $code', ({ code, locale }) => {
  const config = parseTrackConfig({
    API_BASE_URL: 'http://api.internal:3000',
    TRACK_HOSTS: `https://track.example=${code}`,
    TRACK_TIME_ZONE: 'UTC',
    TRACK_LOCALE: locale,
    BFF_CLIENT_ADDRESS_KEY_ID: 'track-1',
    BFF_CLIENT_ADDRESS_SECRET: SECRET,
  });
  let address = 0;
  const request = (body?: string, extra: Record<string, string> = {}) =>
    new Request(`https://track.example/t/${TOKEN}/chat`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: 'track.example',
        'x-drive-client-address': `203.0.113.${(address += 1)}`,
        cookie: 'session=secret',
        authorization: 'Bearer secret',
        'x-client-address': 'forged',
        ...(body === undefined
          ? {}
          : { 'content-type': 'application/json', origin: 'https://track.example' }),
        ...extra,
      },
      ...(body === undefined ? {} : { body }),
    });
  const upstream = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers })),
    );
  const relay = (req: Request, action: ChatAction, fetchImpl: typeof fetch, token = TOKEN) =>
    relayChat(config, req, token, action, fetchImpl);

  it('reads with the page language, Market and signed address, and nothing of the browser', async () => {
    const chat = { enabled: true, open: true, messages: [], quickReplies: [], maxLength: 300 };
    const fetchImpl = upstream(200, { ...chat, extra: 'dropped' });
    const response = await relay(request(), { kind: 'read' }, fetchImpl);
    expect(await response.json()).toEqual(chat);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.internal:3000/communications/links/${TOKEN}/chat?lang=${locale}`);
    const sent = new Headers(init?.headers);
    expect(sent.get('x-market-id')).toBe(code);
    expect(sent.get('x-client-address')).toMatch(/^v1;k=track-1;/);
    expect([...sent.keys()].sort()).toEqual(['accept', 'x-client-address', 'x-market-id']);
  });

  it('posts a rebuilt body and reports one message', async () => {
    const posted = upstream(201, message);
    const response = await relay(
      request('{"body":" Hi ","channel":"dispatch"}'),
      { kind: 'post' },
      posted,
    );
    expect(response.status).toBe(201);
    expect(posted.mock.calls[0]![1]?.body).toBe('{"body":"Hi"}');
    const sent = new Headers(posted.mock.calls[0]![1]?.headers);
    expect(sent.has('cookie') || sent.has('authorization')).toBe(false);

    const reported = upstream(201, { reportId: 'r1' });
    await relay(request('{"reason":"rude"}'), { kind: 'report', messageId: 'm1' }, reported);
    expect(reported.mock.calls[0]![0]).toBe(
      `http://api.internal:3000/communications/links/${TOKEN}/chat/m1/reports`,
    );
  });

  it('refuses a malformed token, message id, body or origin without calling the API', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const status = async (req: Request, action: ChatAction, token?: string) =>
      (await relay(req, action, fetchImpl, token)).status;
    const post = { kind: 'post' } as const;
    expect(await status(request(), { kind: 'read' }, '../x')).toBe(404);
    expect(await status(request(), { kind: 'read' }, 'A'.repeat(42))).toBe(404);
    expect(await status(request('{"reason":"x"}'), { kind: 'report', messageId: '..' })).toBe(400);
    expect(await status(request('{"body":"  "}'), post)).toBe(400);
    expect(await status(request('nope'), post)).toBe(400);
    expect(await status(request('{"body":"a"}', { 'content-type': 'text/plain' }), post)).toBe(400);
    expect(await status(request(`{"body":"${'a'.repeat(MAX_BODY_BYTES)}"}`), post)).toBe(413);
    expect(await status(request('{"body":"a"}', { origin: 'https://evil.example' }), post)).toBe(
      403,
    );
    expect(await status(request('{"body":"a"}', { 'sec-fetch-site': 'cross-site' }), post)).toBe(
      403,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [404, 404, 'unavailable'],
    [409, 409, 'closed'],
    [429, 429, 'throttled'],
    [403, 503, 'error'],
    [500, 503, 'error'],
  ])('turns the API %i into %i without its code', async (from, to, answer) => {
    const fetchImpl = upstream(from, { code: 'communications.secret' }, { 'retry-after': '12' });
    const response = await relay(request('{"quickReply":0}'), { kind: 'post' }, fetchImpl);
    expect(response.status).toBe(to);
    expect(await response.json()).toEqual({ code: answer });
    expect(response.headers.get('retry-after')).toBe(from === 429 ? '12' : null);
  });
});

describe('the same-origin rule', () => {
  const same = (headers: Record<string, string>) =>
    isSameOrigin(new Headers(headers), 'https://track.example');
  it('trusts Sec-Fetch-Site, else needs the matching Origin', () => {
    expect(same({ 'sec-fetch-site': 'same-origin', origin: 'null' })).toBe(true);
    expect(same({ origin: 'https://track.example' })).toBe(true);
    expect(same({ origin: 'null' })).toBe(false);
    expect(same({})).toBe(false);
    expect(same({ 'sec-fetch-site': 'same-site' })).toBe(false);
  });
});

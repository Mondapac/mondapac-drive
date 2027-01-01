import { describe, expect, it, vi } from 'vitest';
import { parseTrackConfig } from './config.ts';
import {
  fetchFeedback,
  fromThisPage,
  languageParam,
  readSmallJson,
  readWrite,
  relayPhoto,
  relayWrite,
} from './feedback-api.ts';
import { FEEDBACK } from './test-feedback.ts';
import { TEST_MARKETS } from './test-markets.ts';

const TOKEN = 'B'.repeat(43);
const SECRET = Buffer.alloc(32, 7).toString('base64');

describe.each(TEST_MARKETS)('the feedback relay in market $code', ({ code }) => {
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
    authorization: 'Bearer x',
    'accept-language': 'fa-IR,fa;q=0.9,en;q=0.5',
  });
  const ok = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('reads the view with ?lang, the Market and the browser language, never a cookie', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(ok(FEEDBACK)));
    const answer = await fetchFeedback(config, host, incoming, TOKEN, 'fa', fetchImpl);
    expect(answer.kind).toBe('ok');
    expect(JSON.stringify(answer)).not.toContain('never reaches');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://api.internal:3000/feedback/links/${TOKEN}?lang=fa`);
    const sent = new Headers(init.headers);
    expect(sent.get('x-market-id')).toBe(code);
    expect(sent.get('accept-language')).toBe('fa-IR,fa;q=0.9,en;q=0.5');
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
  });

  it('answers unavailable for a malformed token without calling, and for a 404', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 404 })));
    expect((await fetchFeedback(config, host, incoming, 'short', null, fetchImpl)).kind).toBe(
      'unavailable',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await fetchFeedback(config, host, incoming, TOKEN, null, fetchImpl)).kind).toBe(
      'unavailable',
    );
  });

  it('sends a rebuilt write, then answers the fresh view', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(ok({ score: 4 }, 201))
      .mockResolvedValueOnce(ok(FEEDBACK));
    const write = readWrite({ action: 'rating', score: 4, tags: ['on-time'], sneaky: true })!;
    const response = await relayWrite(config, host, incoming, TOKEN, write, 'en', fetchImpl);
    expect(response.status).toBe(200);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://api.internal:3000/feedback/links/${TOKEN}/rating`);
    expect(JSON.parse(init.body as string)).toEqual({ score: 4, tags: ['on-time'], comment: null });
    expect(((await response.json()) as { view: unknown }).view).toBeDefined();
  });

  it("passes only the API's error code, and no checkout URL that is not https", async () => {
    const refused = vi.fn().mockResolvedValue(ok({ code: 'feedback.too-late', message: 'x' }, 409));
    const write = readWrite({ action: 'preferences', safePlace: 'Porch' })!;
    const response = await relayWrite(config, host, incoming, TOKEN, write, null, refused);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ code: 'feedback.too-late' });
    const plain = vi.fn().mockResolvedValue(ok({ checkoutUrl: 'http://pay.example/x' }, 201));
    const tip = await relayWrite(
      config,
      host,
      incoming,
      TOKEN,
      readWrite({ action: 'tip', amount: 500 })!,
      null,
      plain,
    );
    expect(tip.status).toBe(502);
  });

  it('streams only an image of a known type and size for the proof photo', async () => {
    const image = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/jpeg', 'content-length': '3' },
      }),
    );
    const photo = await relayPhoto(config, host, incoming, TOKEN, image);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('x-content-type-options')).toBe('nosniff');
    const html = vi.fn().mockResolvedValue(
      new Response('<script>', {
        headers: { 'content-type': 'text/html', 'content-length': '8' },
      }),
    );
    expect((await relayPhoto(config, host, incoming, TOKEN, html)).status).toBe(404);
  });
});

describe('the write rules', () => {
  it('accepts only same-origin writes from this page', () => {
    expect(fromThisPage(new Headers({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(fromThisPage(new Headers({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(
      fromThisPage(new Headers({ origin: 'https://track.example', host: 'track.example' })),
    ).toBe(true);
    expect(
      fromThisPage(new Headers({ origin: 'https://evil.example', host: 'track.example' })),
    ).toBe(false);
    expect(fromThisPage(new Headers({}))).toBe(false);
  });

  it('rebuilds each write and refuses anything off', () => {
    expect(readWrite({ action: 'preferences' })).toBeUndefined();
    expect(readWrite({ action: 'preferences', dropPreference: 'throw_it' })).toBeUndefined();
    expect(readWrite({ action: 'rating', score: 6 })).toBeUndefined();
    expect(readWrite({ action: 'rating', score: 3, tags: ['<b>'] })).toBeUndefined();
    expect(readWrite({ action: 'problem', type: 'Damaged!' })).toBeUndefined();
    expect(readWrite({ action: 'tip', amount: 1.5 })).toBeUndefined();
    expect(readWrite({ action: 'request', kind: 'reschedule' })).toBeUndefined();
    expect(readWrite({ action: 'delete' })).toBeUndefined();
    expect(readWrite({ action: 'problem', type: 'damaged' })).toEqual({
      action: 'problem',
      body: { type: 'damaged', comment: null },
    });
    expect(languageParam('fa')).toBe('?lang=fa');
    expect(languageParam('fa&x=1')).toBe('');
  });

  it('reads at most 8 KB of JSON', async () => {
    const small = new Request('https://track.example/t', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'tip', amount: 1 }),
    });
    expect(await readSmallJson(small)).toEqual({ action: 'tip', amount: 1 });
    const big = new Request('https://track.example/t', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ comment: 'x'.repeat(9000) }),
    });
    expect(await readSmallJson(big)).toBeUndefined();
    const form = new Request('https://track.example/t', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1',
    });
    expect(await readSmallJson(form)).toBeUndefined();
  });
});

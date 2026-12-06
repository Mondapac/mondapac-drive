import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// The agent hub's relay entries (package 57): exact paths, UUID ids, same-origin POSTs only, and
// nothing of the hub that the panel does not use (CSV import, the marketplace webhook).

const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Zedland',
  locale: 'en',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};
const sameOrigin = {
  host: 'admin.localhost:3002',
  origin: 'http://admin.localhost:3002',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};
const ID = '0190a000-0000-7000-8000-000000000001';
const ok = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
const send = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
  new Request(`http://admin.localhost:3002/api/${path}`, {
    method,
    headers,
    ...(method === 'GET' ? {} : { body: '{}' }),
  });

const POSTS = [
  'identity/agent/sign-in',
  'identity/agent/sign-out',
  'agents/join',
  'agents/me/redeem',
  'agents/me/threads',
  'agents/admin/codes',
  'agents/admin/statements/close',
  `agents/admin/agents/${ID}/rate`,
  `agents/admin/agents/${ID}/suspend`,
  `agents/admin/agents/${ID}/reinstate`,
  `agents/admin/agents/${ID}/referrals`,
  `agents/admin/agents/${ID}/threads`,
  `agents/admin/codes/${ID}/revoke`,
  `agents/admin/referrals/${ID}/reassign`,
  `agents/admin/referrals/${ID}/end`,
  `agents/admin/statements/${ID}/approve`,
  `agents/admin/statements/${ID}/mark-paid`,
  `agents/admin/threads/${ID}/messages`,
  `agents/admin/threads/${ID}/flags`,
  `agents/admin/flags/${ID}/acknowledge`,
  `agents/admin/flags/${ID}/resolve`,
  `agents/me/threads/${ID}/messages`,
  `agents/me/threads/${ID}/flags`,
];

describe('relay: agent hub', () => {
  it.each(POSTS)('relays a same-origin POST to %s', async (path) => {
    const fetchImpl = ok();
    const response = await relay(config, send('POST', path), path.split('/'), fetchImpl);
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
  });

  it.each(POSTS)('refuses a cross-site POST to %s', async (path) => {
    const fetchImpl = ok();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const response = await relay(config, send('POST', path, crossSite), path.split('/'), fetchImpl);
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    // Not used by the panel: the CSV import, the marketplace's webhook, a flag resolved by an
    // agent, reads through the relay (pages read on the server) and near misses of the ids.
    ['POST', 'agents/admin/sales/import'],
    ['POST', 'agents/webhooks/net-sales'],
    ['POST', `agents/me/flags/${ID}/resolve`],
    ['GET', 'agents/admin/agents'],
    ['GET', `agents/admin/agents/${ID}`],
    ['GET', 'agents/me'],
    ['GET', 'identity/agent/session'],
    ['POST', 'agents/admin/agents/not-a-uuid/rate'],
    ['POST', `agents/admin/agents/${ID}/rate/extra`],
    ['POST', `agents/admin/agents/${ID}%2F../rate`],
    ['POST', `agents/admin/codes/${ID}`],
    ['PUT', `agents/admin/agents/${ID}/rate`],
    ['DELETE', `agents/admin/codes/${ID}`],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['agents/admin/stream', 'agents/me/stream'])(
    'streams %s through without buffering, query dropped',
    async (path) => {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(
          new Response('data: {}\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          }),
        ),
      );
      const request = send('GET', `${path}?token=x`);
      const response = await relay(config, request, path.split('/'), fetchImpl);
      expect(response.headers.get('content-type')).toBe('text/event-stream');
      expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
      expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
    },
  );
});

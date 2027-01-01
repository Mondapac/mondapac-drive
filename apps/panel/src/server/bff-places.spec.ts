import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Package 94's relay entries: the three commands on a remembered address. Exact paths, UUID ids,
// same-origin only; every read stays on the page server, so no access code path reaches a browser.

const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Zedland',
  locale: 'en',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
  timeZone: 'Pacific/Auckland',
};
const sameOrigin = {
  host: 'admin.localhost:3002',
  origin: 'http://admin.localhost:3002',
  'sec-fetch-site': 'same-origin',
};
const ID = '0190a000-0000-7000-8000-000000000001';
const ok = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
const send = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
  new Request(`http://admin.localhost:3002/api/${path}`, { method, headers });

const COMMANDS = [
  ['POST', `places/admin/places/${ID}/notes/${ID}/hide`],
  ['DELETE', `places/admin/places/${ID}/access-code`],
  ['DELETE', `places/admin/places/${ID}/pin`],
] as const;

describe('relay: places (package 94)', () => {
  it.each(COMMANDS)('forwards a same-origin %s of %s', async (method, path) => {
    const fetchFn = ok();
    const answer = await relay(config, send(method, path), path.split('/'), fetchFn);
    expect(answer.status).toBe(200);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
  });

  it.each(COMMANDS)('refuses a cross-site %s of %s', async (method, path) => {
    const fetchFn = ok();
    const answer = await relay(
      config,
      send(method, path, { ...sameOrigin, 'sec-fetch-site': 'cross-site' }),
      path.split('/'),
      fetchFn,
    );
    expect(answer.status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    ['DELETE', 'places/admin/places/not-a-uuid/pin'],
    ['DELETE', `places/admin/places/${ID}`],
    ['GET', 'places/admin/places'],
    ['GET', `places/admin/places/${ID}`],
    ['GET', `places/courier/deliveries/${ID}/stops/dropoff`],
  ])('refuses %s %s', async (method, path) => {
    const fetchFn = ok();
    const answer = await relay(config, send(method, path), path.split('/'), fetchFn);
    expect(answer.status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

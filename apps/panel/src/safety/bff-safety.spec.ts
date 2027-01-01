import { describe, expect, it, vi } from 'vitest';
import { relay } from '../server/bff.ts';
import type { PanelConfig } from '../server/config.ts';

// Package 91's relay entries: the safety commands. Reads are made by the page server.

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

describe('relay: courier safety', () => {
  it.each([
    'safety/admin/zones',
    `safety/admin/zones/${ID}/end`,
    `safety/admin/alerts/${ID}/acknowledge`,
    `safety/admin/alerts/${ID}/resolve`,
    `safety/admin/reports/${ID}/review`,
  ])('relays a same-origin POST to %s and refuses a cross-site one', async (path) => {
    const fetchImpl = ok();
    const response = await relay(config, send('POST', path), path.split('/'), fetchImpl);
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
    const blocked = ok();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const refused = await relay(config, send('POST', path, crossSite), path.split('/'), blocked);
    expect(refused.status).toBe(403);
    expect(blocked).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', `safety/admin/alerts/${ID}`],
    ['POST', 'safety/admin/alerts/not-a-uuid/resolve'],
    ['POST', `safety/admin/alerts/${ID}`],
    ['POST', 'safety/courier/emergency'],
    ['DELETE', `safety/admin/zones/${ID}`],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

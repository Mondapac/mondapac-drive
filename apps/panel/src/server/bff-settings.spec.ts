import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Package 69's relay entries: settings changes and their decisions. Exact paths, UUID ids,
// same-origin writes only; every read (a settings page, the change list) stays on the page server.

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

const WRITES: readonly (readonly [string, string])[] = [
  ['POST', 'settings/admin/pricing/changes'],
  ['POST', 'settings/admin/dispatch/changes'],
  ['POST', 'settings/admin/operations/changes'],
  ['POST', `settings/admin/pricing/changes/${ID}/approve`],
  ['POST', `settings/admin/pricing/changes/${ID}/reject`],
  ['POST', `settings/admin/pricing/changes/${ID}/withdraw`],
  ['POST', `settings/admin/dispatch/changes/${ID}/withdraw`],
  ['POST', `settings/admin/operations/changes/${ID}/withdraw`],
  ['POST', `settings/admin/operations/changes/${ID}/approve`],
  ['POST', `settings/admin/operations/changes/${ID}/reject`],
  // The cold-chain dispatch limit waits for a second admin (package 81, Hassan L4).
  ['POST', `settings/admin/dispatch/changes/${ID}/approve`],
  ['POST', `settings/admin/dispatch/changes/${ID}/reject`],
];

describe('relay: settings changes', () => {
  it.each(WRITES)('relays a same-origin %s to %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
  });

  it.each(WRITES)('refuses a cross-site %s to %s', async (method, path) => {
    const fetchImpl = ok();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const response = await relay(config, send(method, path, crossSite), path.split('/'), fetchImpl);
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    // Reads go through the page server, not the relay.
    ['GET', 'settings/admin/sections/rate-card'],
    ['GET', 'settings/admin/changes'],
    // Near misses of the templates.
    ['POST', 'settings/admin/dispatch/changes/not-a-uuid/approve'],
    ['POST', 'settings/admin/pricing/changes/not-a-uuid/approve'],
    ['POST', `settings/admin/pricing/changes/${ID}/approve/extra`],
    ['PUT', 'settings/admin/pricing/changes'],
    ['POST', 'settings/admin/other/changes'],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

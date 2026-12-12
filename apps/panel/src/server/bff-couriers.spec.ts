import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Package 66's relay entries: the roster's and profile's actions and the shift plan's edits.
// Exact paths, UUID ids, same-origin writes only; every read stays on the page server.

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
  ['POST', `fleet/admin/couriers/${ID}/force-offline`],
  ['POST', `fleet/admin/couriers/${ID}/messages`],
  ['PUT', 'fleet/admin/shift-plans/shifts'],
  ['POST', `fleet/admin/shift-plans/shifts/${ID}/remove`],
  ['POST', 'fleet/admin/shift-plans/copy'],
  ['POST', 'fleet/admin/shift-plans/publish'],
  // The bulk invite calls the existing route once per address.
  ['POST', 'identity/admin/couriers/invitations'],
];

describe('relay: courier roster, profile and shift plans', () => {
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
    ['GET', 'fleet/admin/shift-plans'],
    ['GET', `fleet/admin/couriers/${ID}/performance`],
    ['GET', `fleet/admin/couriers/${ID}/messages`],
    // Near misses of the templates and methods.
    ['POST', 'fleet/admin/couriers/not-a-uuid/force-offline'],
    ['POST', `fleet/admin/couriers/${ID}/force-offline/extra`],
    ['PUT', `fleet/admin/couriers/${ID}/messages`],
    ['POST', 'fleet/admin/shift-plans/shifts'],
    ['PUT', 'fleet/admin/shift-plans/copy'],
    ['POST', `fleet/admin/shift-plans/shifts/${ID}`],
    ['POST', 'fleet/admin/shift-plans/shifts/not-a-uuid/remove'],
    ['DELETE', `fleet/admin/shift-plans/shifts/${ID}`],
    ['POST', 'fleet/courier/me/shift-plan'],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

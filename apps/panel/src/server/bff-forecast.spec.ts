import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Handoff 100: open a shift for gig couriers from a gap, and cancel one.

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

describe('relay: demand forecast', () => {
  it.each([
    ['POST', 'forecasting/admin/open-shifts'],
    ['POST', `forecasting/admin/open-shifts/${ID}/cancel`],
  ])('relays a same-origin %s to %s and refuses a cross-site one', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
    const blocked = ok();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const refused = await relay(config, send(method, path, crossSite), path.split('/'), blocked);
    expect(refused.status).toBe(403);
    expect(blocked).not.toHaveBeenCalled();
  });

  it.each([
    ['PUT', 'forecasting/admin/open-shifts'],
    ['POST', 'forecasting/admin/open-shifts/not-a-uuid/cancel'],
    ['POST', `forecasting/admin/open-shifts/${ID}/cancel/extra`],
    ['POST', `forecasting/admin/open-shifts/${ID}`],
    ['POST', `forecasting/admin/open-shifts/${ID}/claim`],
    ['POST', 'forecasting/courier/open-shifts'],
    ['DELETE', `forecasting/admin/open-shifts/${ID}`],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

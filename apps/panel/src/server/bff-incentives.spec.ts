import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Handoff 98: create, approve, reject and cancel an incentive campaign.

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

describe('relay: courier incentives', () => {
  it.each([
    ['POST', 'incentives/admin/campaigns'],
    ['POST', `incentives/admin/campaigns/${ID}/approve`],
    ['POST', `incentives/admin/campaigns/${ID}/reject`],
    ['POST', `incentives/admin/campaigns/${ID}/cancel`],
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
    ['PUT', 'incentives/admin/campaigns'],
    ['POST', 'incentives/admin/campaigns/not-a-uuid/approve'],
    ['POST', `incentives/admin/campaigns/${ID}/approve/extra`],
    ['POST', `incentives/admin/campaigns/${ID}`],
    ['DELETE', `incentives/admin/campaigns/${ID}`],
    ['POST', 'incentives/courier/me'],
    ['GET', 'incentives/courier/me'],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

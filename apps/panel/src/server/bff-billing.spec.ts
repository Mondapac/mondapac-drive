import { describe, expect, it, vi } from 'vitest';
import { relay, sellerKeyOf } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Package 67's relay entries: prepare and issue a statement, and a seller's ops profile.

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

describe('relay: settlement', () => {
  it.each([
    ['POST', 'billing/admin/statements'],
    ['POST', `billing/admin/statements/${ID}/issue`],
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
    ['GET', 'billing/admin/statements'],
    ['GET', `billing/admin/statements/${ID}`],
    ['PUT', 'billing/admin/statements'],
    ['POST', 'billing/admin/statements/not-a-uuid/issue'],
    ['POST', `billing/admin/statements/${ID}/issue/extra`],
    ['POST', `billing/admin/statements/${ID}`],
    ['DELETE', `billing/admin/statements/${ID}`],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('relay: seller profile', () => {
  it('sends the profile of a seller key once encoded, whether the segment arrives decoded or not', async () => {
    for (const segment of ['crescent halal meats', 'crescent%20halal%20meats']) {
      const fetchImpl = ok();
      const path = ['delivery', 'admin', 'sellers', segment, 'profile'];
      const response = await relay(config, send('PUT', path.join('/')), path, fetchImpl);
      expect(response.status).toBe(200);
      expect(fetchImpl).toHaveBeenCalledWith(
        'http://api.test/delivery/admin/sellers/crescent%20halal%20meats/profile',
        expect.anything(),
      );
    }
  });

  it('keeps a question mark or hash in a key out of the query', async () => {
    const fetchImpl = ok();
    const path = ['delivery', 'admin', 'sellers', 'a?b#c', 'profile'];
    await relay(config, send('PUT', 'delivery/admin/sellers/a%3Fb%23c/profile'), path, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.test/delivery/admin/sellers/a%3Fb%23c/profile',
      expect.anything(),
    );
  });

  it('refuses a key that is empty, too long, a dot segment, or has a slash or control character', async () => {
    for (const segment of ['', 'x'.repeat(121), 'a%2Fb', 'a%00b', '..', '%2E%2E']) {
      const fetchImpl = ok();
      const path = ['delivery', 'admin', 'sellers', segment, 'profile'];
      const response = await relay(config, send('PUT', path.join('/')), path, fetchImpl);
      expect(response.status, segment).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['POST', 'delivery/admin/sellers/crescent/profile'],
    ['GET', 'delivery/admin/sellers/crescent/profile'],
    ['PUT', 'delivery/admin/sellers/crescent'],
    ['PUT', 'delivery/admin/sellers/crescent/profile/extra'],
    ['PUT', 'delivery/admin/merchants/crescent/profile'],
  ])('answers 404 for %s %s', async (method, path) => {
    const fetchImpl = ok();
    const response = await relay(config, send(method, path), path.split('/'), fetchImpl);
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads a key', () => {
    expect(sellerKeyOf('zaytoun%20grocer')).toBe('zaytoun grocer');
    expect(sellerKeyOf('a/b')).toBeNull();
    expect(sellerKeyOf('..')).toBeNull();
    expect(sellerKeyOf('%2E%2E')).toBeNull();
    expect(sellerKeyOf('100% halal')).toBe('100% halal');
  });
});

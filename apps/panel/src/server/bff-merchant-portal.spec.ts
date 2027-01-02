import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// The merchant portal's relay entries (package 106): exact paths, UUID ids, same-origin writes
// only, the larger body of the CSV import, and nothing else of the portal or the API.

const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Zedland',
  locale: 'en',
  timeZone: 'Pacific/Auckland',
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
const send = (method: string, path: string, headers = sameOrigin, body = '{}') =>
  new Request(`http://admin.localhost:3002/api/${path}`, {
    method,
    headers,
    ...(method === 'GET' ? {} : { body }),
  });
const go = (request: Request, path: string, fetchImpl = ok()) =>
  relay(config, request, path.split('/'), fetchImpl, () => undefined).then((response) => ({
    status: response.status,
    fetchImpl,
  }));

const ALLOWED: readonly (readonly [string, string])[] = [
  ...[
    'identity/merchant-user/sign-in',
    'identity/merchant-user/sign-in/second-factor',
    'identity/merchant-user/sign-out',
    'identity/merchant-user/second-factor/enrol',
    'identity/merchant-user/second-factor/confirm',
    'identity/merchant-user/second-factor/remove',
    'identity/merchant-user/password-reset',
    'identity/merchant-user/password-reset/confirm',
    'merchant-portal/public/sign-up',
    'merchant-portal/public/verify-email',
    'merchant-portal/public/accept-invitation',
    'merchant-portal/team/invitations',
    'merchant-portal/quotes',
    'merchant-portal/deliveries',
    'merchant-portal/imports',
    'merchant-portal/keys',
    'merchant-portal/webhooks',
    `merchant-portal/team/${ID}/remove`,
    `merchant-portal/deliveries/${ID}/cancel`,
    `merchant-portal/deliveries/${ID}/tracking-link`,
    `merchant-portal/keys/${ID}/revoke`,
    `merchant-portal/webhooks/${ID}/rotate-secret`,
    `merchant-portal/webhooks/${ID}/disable`,
    `merchant-portal/admin/merchants/${ID}/approve`,
    `merchant-portal/admin/merchants/${ID}/decline`,
    `merchant-portal/admin/merchants/${ID}/invite-owner`,
    `merchant-portal/admin/merchants/${ID}/reset-second-factor`,
  ].map((path) => ['POST', path] as const),
  ['PUT', `merchant-portal/team/${ID}/role`],
  ['PUT', `merchant-portal/webhooks/${ID}/event-types`],
  ['DELETE', `merchant-portal/team/invitations/${ID}`],
  ['PATCH', 'merchant-portal/me/merchant'],
  ['PATCH', `merchant-portal/deliveries/${ID}/instructions`],
];

describe('relay: merchant portal', () => {
  it.each(ALLOWED)('relays a same-origin %s %s', async (method, path) => {
    const { status, fetchImpl } = await go(send(method, path), path);
    expect(status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
  });

  it.each(ALLOWED)('refuses a cross-site %s %s', async (method, path) => {
    const headers = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const { status, fetchImpl } = await go(send(method, path, headers), path);
    expect(status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', 'merchant-portal/me'],
    ['GET', 'merchant-portal/keys'],
    ['GET', 'identity/merchant-user/session'],
    ['GET', 'merchant-portal/admin/merchants'],
    ['POST', 'merchant-portal/me/merchant'],
    ['POST', 'merchant-portal/keys/not-a-uuid/revoke'],
    ['POST', `merchant-portal/deliveries/${ID}/book-again`],
    ['DELETE', `merchant-portal/team/${ID}`],
    ['PATCH', 'merchant-portal/me'],
    ['POST', 'v1/deliveries'],
  ])('does not relay %s %s', async (method, path) => {
    const { status, fetchImpl } = await go(send(method, path), path);
    expect(status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('takes a CSV of 512 KB on the import path only', async () => {
    const body = JSON.stringify({ csv: 'a'.repeat(512 * 1024) });
    const path = 'merchant-portal/imports';
    expect((await go(send('POST', path, sameOrigin, body), path)).status).toBe(200);
    const other = 'merchant-portal/deliveries';
    expect((await go(send('POST', other, sameOrigin, body), other)).status).toBe(413);
    const huge = JSON.stringify({ csv: 'a'.repeat(1200 * 1024) });
    expect((await go(send('POST', path, sameOrigin, huge), path)).status).toBe(413);
  });
});

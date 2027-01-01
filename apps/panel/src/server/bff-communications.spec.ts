import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Handoff 90's relay entries: exact paths, UUID ids, same-origin writes only. The lists and the
// transcript are read by the page server only, never through the browser.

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
const WRITES = [
  `communications/admin/deliveries/${ID}/messages`,
  `communications/admin/reports/${ID}/resolve`,
  `communications/admin/relays/${ID}/close`,
];
const ok = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
const send = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
  new Request(`http://admin.localhost:3002/api/${path}`, {
    method,
    headers,
    ...(method === 'GET' ? {} : { body: '{}' }),
  });

describe('relay: communications (handoff 90)', () => {
  it.each(WRITES)('forwards a same-origin POST of %s', async (path) => {
    const fetchFn = ok();
    const answer = await relay(config, send('POST', path), path.split('/'), fetchFn);
    expect(answer.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each(WRITES)('refuses a cross-site POST of %s', async (path) => {
    const fetchFn = ok();
    const headers = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    const answer = await relay(config, send('POST', path, headers), path.split('/'), fetchFn);
    expect(answer.status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', 'communications/admin/deliveries/not-a-uuid/messages'],
    ['POST', `communications/courier/deliveries/${ID}/messages`],
    ['GET', `communications/admin/deliveries/${ID}/transcript`],
    ['GET', 'communications/admin/reports'],
    ['GET', 'communications/admin/relays'],
  ])('refuses %s %s', async (method, path) => {
    const fetchFn = ok();
    const answer = await relay(config, send(method, path), path.split('/'), fetchFn);
    expect(answer.status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

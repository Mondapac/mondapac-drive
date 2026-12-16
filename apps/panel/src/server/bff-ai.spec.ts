import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Handoff 84's relay entries: the AI summary of the report and "why is this delivery late". Exact
// paths, UUID ids, same-origin writes only; the status reads stay on the page server.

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

describe('relay: AI suggestions (handoff 84)', () => {
  it.each([
    'reporting/admin/report/ai-summary',
    `delivery/admin/deliveries/${ID}/ai/delay-explanation`,
  ])('forwards a same-origin POST of %s', async (path) => {
    const fetchFn = ok();
    const answer = await relay(config, send('POST', path), path.split('/'), fetchFn);
    expect(answer.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['POST', 'delivery/admin/deliveries/not-a-uuid/ai/delay-explanation'],
    ['GET', 'reporting/admin/report/ai-summary/status'],
    ['GET', 'settings/admin/ai/status'],
    ['POST', 'reporting/admin/report/ai-summary/extra'],
  ])('refuses %s %s', async (method, path) => {
    const fetchFn = ok();
    const answer = await relay(config, send(method, path), path.split('/'), fetchFn);
    expect(answer.status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refuses a cross-site POST', async () => {
    const fetchFn = ok();
    const path = 'reporting/admin/report/ai-summary';
    const answer = await relay(
      config,
      send('POST', path, { ...sameOrigin, 'sec-fetch-site': 'cross-site' }),
      path.split('/'),
      fetchFn,
    );
    expect(answer.status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

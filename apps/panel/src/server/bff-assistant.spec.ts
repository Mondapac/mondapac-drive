import { describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// Package 103's relay entries: the help preview (a POST), the copilot status and its
// two suggestions (same-origin POSTs with the CSRF header), and the larger settings body.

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
  'x-csrf-token': 'token',
};
const ID = '0190a000-0000-7000-8000-000000000001';
const ok = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
const send = (method: string, path: string, body = '{}', headers = sameOrigin) =>
  new Request(`http://admin.localhost:3002/api/${path}`, {
    method,
    headers,
    ...(method === 'GET' ? {} : { body }),
  });
const pathOf = (path: string) => (path.split('?')[0] as string).split('/');

describe('relay: assistant (package 103)', () => {
  it('forwards the preview as a same-origin POST, the question in the body', async () => {
    const fetchFn = ok();
    const path = 'assistant/admin/help-preview';
    const body = JSON.stringify({ locale: 'fa', q: 'پول' });
    const answer = await relay(config, send('POST', path, body), pathOf(path), fetchFn);
    expect(answer.status).toBe(200);
    expect(fetchFn.mock.calls[0]?.[0]).toBe('http://api.test/assistant/admin/help-preview');
    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe(body);
    expect((fetchFn.mock.calls[0]?.[1]?.headers as Headers).get('x-csrf-token')).toBe('token');
  });

  it('forwards the copilot status', async () => {
    const fetchFn = ok();
    const path = 'assistant/admin/copilot/status';
    expect((await relay(config, send('GET', path), pathOf(path), fetchFn)).status).toBe(200);
  });

  it.each([
    `assistant/admin/deliveries/${ID}/summary`,
    `assistant/admin/deliveries/${ID}/reply-draft`,
  ])('forwards a same-origin POST of %s with its CSRF token', async (path) => {
    const fetchFn = ok();
    const answer = await relay(config, send('POST', path), pathOf(path), fetchFn);
    expect(answer.status).toBe(200);
    const headers = fetchFn.mock.calls[0]?.[1]?.headers as Headers;
    expect(headers.get('x-csrf-token')).toBe('token');
  });

  it.each([
    ['POST', 'assistant/admin/deliveries/not-a-uuid/summary'],
    ['GET', `assistant/admin/deliveries/${ID}/summary`],
    ['GET', 'assistant/admin/help-preview?locale=en&q=pay'],
    ['GET', 'assistant/courier/help'],
  ])('refuses %s %s', async (method, path) => {
    const fetchFn = ok();
    expect((await relay(config, send(method, path), pathOf(path), fetchFn)).status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refuses a cross-site POST', async () => {
    const fetchFn = ok();
    const path = `assistant/admin/deliveries/${ID}/reply-draft`;
    const request = send('POST', path, '{}', { ...sameOrigin, 'sec-fetch-site': 'cross-site' });
    expect((await relay(config, request, pathOf(path), fetchFn)).status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('lets a settings change carry the articles, and nothing else that large', async () => {
    const fetchFn = ok();
    const body = JSON.stringify({ text: 'x'.repeat(40 * 1024) });
    const settings = 'settings/admin/operations/changes';
    const saved = await relay(config, send('POST', settings, body), pathOf(settings), fetchFn);
    expect(saved.status).toBe(200);
    const other = 'settings/admin/dispatch/changes';
    const refused = await relay(config, send('POST', other, body), pathOf(other), fetchFn);
    expect(refused.status).toBe(413);
  });
});

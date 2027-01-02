import { describe, expect, it, vi } from 'vitest';
import { relay } from '../../server/bff.ts';
import type { PanelConfig } from '../../server/config.ts';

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

const base = `delivery/admin/deliveries/${ID}`;
const run = async (
  method: string,
  path: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
) => (await relay(config, send(method, path, headers), path.split('/'), fetchImpl)).status;

describe('relay: chain of custody (package 93)', () => {
  it.each([
    ['GET', `${base}/custody`],
    ['GET', `${base}/labels.pdf`],
    ['POST', `${base}/custody/override`],
  ])('relays a same-origin %s to %s', async (method, path) => {
    const fetchImpl = ok();
    expect(await run(method, path, sameOrigin, fetchImpl)).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith(`http://api.test/${path}`, expect.anything());
  });

  it.each([
    ['GET', `${base}/labels.pdf`],
    ['POST', `${base}/custody/override`],
  ])('refuses a cross-site %s to %s', async (method, path) => {
    const fetchImpl = ok();
    const headers = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    expect(await run(method, path, headers, fetchImpl)).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('passes the label PDF through as a download', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('%PDF-1.7', {
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="labels.pdf"',
          },
        }),
      ),
    );
    const path = `${base}/labels.pdf`;
    const response = await relay(config, send('GET', path), path.split('/'), fetchImpl);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toContain('labels.pdf');
    expect(await response.text()).toBe('%PDF-1.7');
  });
});

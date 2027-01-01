// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(createTranslator({ locale: 'en-AU', messages, namespace: namespace as never })),
  getLocale: () => Promise.resolve('en-AU'),
  getTimeZone: () => Promise.resolve('Australia/Brisbane'),
}));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import type { ApiKey, Merchant } from '../ops/types.ts';
import { relay } from '../server/bff.ts';
import type { PanelConfig } from '../server/config.ts';
import { cardsOf } from '../settings/pages.ts';
import type { SettingLeaf } from '../settings/types.ts';
import { displayOf, valueOf } from '../settings/units.ts';
import { accessInput } from './access-input.ts';
import { ClientKeysTable } from './client-keys-table.tsx';
import { parseClientQuery, sortClients } from './query.ts';
import { API_SCOPES, type KeyProfile } from './types.ts';

const call = vi.mocked(callApi);
const MERCHANT = '0190a000-0000-7000-8000-0000000000e1';
const KEY = '0190a000-0000-7000-8000-0000000000f1';
const key: ApiKey = {
  keyId: KEY,
  label: 'store',
  createdAt: '2026-10-20T00:00:00Z',
  lastSeenAt: '2026-10-21T00:00:00Z',
  expiresAt: '2027-10-20T00:00:00Z',
};
const profile: KeyProfile = {
  keyId: KEY,
  merchantId: MERCHANT,
  scopes: ['deliveries:read'],
  requestsPerMinute: 60,
  updatedBy: MERCHANT,
  updatedAt: '2026-10-22T00:00:00Z',
};

async function show(node: ReactElement | Promise<ReactElement>) {
  const element = await node;
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>{element}</NoticeProvider>
    </NextIntlClientProvider>,
  );
}

const table = (profiles: readonly KeyProfile[] | null, canManage = true) =>
  ClientKeysTable({
    merchantId: MERCHANT,
    keys: [key],
    profiles,
    maxRequestsPerMinute: 1200,
    canManage,
    csrfToken: 'csrf',
  });

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('a client’s keys', () => {
  it('shows a key without a profile as all scopes at the default limit', async () => {
    await show(table([]));
    expect(screen.getByText('All scopes')).toBeTruthy();
    expect(screen.getByText('default limit')).toBeTruthy();
  });

  it('shows a profile’s scopes and limit', async () => {
    await show(table([profile]));
    expect(screen.getByText('Read deliveries')).toBeTruthy();
    expect(screen.getByText('60 requests a minute')).toBeTruthy();
  });

  it('never claims all scopes when the profiles could not be read', async () => {
    await show(table(null));
    expect(screen.queryByText('All scopes')).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit access/ })).toBeNull();
  });

  it('offers no edit or revoke without the issue key', async () => {
    await show(table([], false));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('edit access', () => {
  const open = async () => {
    await show(table([]));
    fireEvent.click(screen.getByRole('button', { name: 'Edit access of store' }));
    return within(screen.getByRole('dialog', { name: /Access of the key/ }));
  };

  it('asks for at least one scope and a limit in range before calling', async () => {
    const dialog = await open();
    for (const box of dialog.getAllByRole('checkbox')) fireEvent.click(box);
    fireEvent.change(dialog.getByLabelText('Requests per minute'), { target: { value: '5000' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save access' }));
    expect(dialog.getByText('Choose at least one.')).toBeTruthy();
    expect(dialog.getByText(/from 1 to 1200/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('puts the profile with the CSRF token', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const dialog = await open();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Manage webhooks' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `merchant-api/admin/merchants/${MERCHANT}/keys/${KEY}/profile`,
      { scopes: API_SCOPES.slice(0, -1), requestsPerMinute: null },
      'csrf',
    );
  });

  it('puts the API’s field refusal on the field', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'requestsPerMinute', code: 'range' }] },
      },
    });
    const dialog = await open();
    fireEvent.click(dialog.getByRole('button', { name: 'Save access' }));
    expect(await dialog.findByText(/from 1 to 1200/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('reads the limit text', () => {
    const scopes = new Set(API_SCOPES);
    expect(accessInput(scopes, ' ', null)).toMatchObject({ ok: true, requestsPerMinute: null });
    for (const bad of ['0', '1.5', '-3', 'x']) {
      expect(accessInput(scopes, bad, null).ok, bad).toBe(false);
    }
  });
});

describe('the client list', () => {
  const row = (name: string, activeKeys: number | null) => ({
    merchant: { name, createdAt: '2026-01-01T00:00:00Z' } as Merchant,
    activeKeys,
    endpoints: 0,
  });

  it('sorts by keys with unknown last, and falls back to the name order', () => {
    const rows = [row('B', null), row('C', 2), row('A', 0)];
    expect(sortClients(rows, 'keys').map((item) => item.merchant.name)).toEqual(['C', 'A', 'B']);
    expect(parseClientQuery({ sort: 'bogus', q: '  ' })).toEqual({ q: null, sort: 'name' });
  });
});

describe('Settings > Merchant API', () => {
  const leaf = (path: string): SettingLeaf => ({
    path,
    kind: 'integer',
    value: 1,
    defaultValue: 1,
  });

  it('lays out the cards', () => {
    const cards = cardsOf(
      'merchant-api',
      [
        'merchantApi.enabled',
        'merchantApi.maxPageSize',
        'merchantApi.sandbox.enabled',
        'merchantApi.plugins.shopify',
        'merchantApi.webhookHosts',
      ].map(leaf),
    );
    expect(cards.map((card) => card.id)).toEqual([
      'api-access',
      'api-limits',
      'api-sandbox',
      'api-plugins',
      'api-hosts',
    ]);
  });

  it('turns lines into host names and refuses what is not one', () => {
    expect(displayOf('hosts', ['a.example', 'b.example'], 'AUD')).toBe('a.example\nb.example');
    expect(valueOf('hosts', ' A.Example\nb.example, a.example ', 'AUD')).toEqual([
      'a.example',
      'b.example',
    ]);
    expect(valueOf('hosts', '', 'AUD')).toEqual([]);
    expect(valueOf('hosts', 'https://a.example/x', 'AUD')).toBeNull();
  });
});

describe('relay: key access (package 104)', () => {
  const config: PanelConfig = {
    apiBaseUrl: 'http://api.test',
    hosts: [
      { origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' },
    ],
    passwordMinLength: 15,
    passwordMaxLength: 128,
    marketName: 'Zedland',
    locale: 'en',
    supportEmail: 'support@example.com',
    clientAddressKey: null,
    timeZone: 'Pacific/Auckland',
  };
  const put = async (path: string, origin = 'http://admin.localhost:3002') => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const request = new Request(`http://admin.localhost:3002/api/${path}`, {
      method: 'PUT',
      headers: {
        host: 'admin.localhost:3002',
        origin,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    const answer = await relay(config, request, path.split('/'), fetchFn);
    return { status: answer.status, forwarded: fetchFn.mock.calls.length };
  };
  const path = `merchant-api/admin/merchants/${MERCHANT}/keys/${KEY}/profile`;

  it('forwards only the exact same-origin profile path', async () => {
    expect(await put(path)).toEqual({ status: 200, forwarded: 1 });
    expect(await put(path, 'http://evil.test')).toEqual({ status: 403, forwarded: 0 });
    for (const other of [`${path}/x`, path.replace(KEY, 'abc')]) {
      expect(await put(other), other).toEqual({ status: 404, forwarded: 0 });
    }
  });
});

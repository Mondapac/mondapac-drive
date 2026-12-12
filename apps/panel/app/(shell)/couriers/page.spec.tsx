// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { CourierSummary } from '../../../src/fleet/types.ts';
import type { AdminSession } from '../../../src/server/session.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  sample: vi.fn(),
  pings: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../src/couriers/roster-read.ts', () => ({
  readFleetSample: mocks.sample,
  readPingAges: mocks.pings,
}));
vi.mock('../../../src/deliveries/names.ts', () => ({
  namesFor: () =>
    Promise.resolve({
      merchants: new Map(),
      couriers: new Map([['acc-1', 'Noor Haddad']]),
      activeCouriers: [],
    }),
}));
vi.mock('../../../src/fleet/fleet-ids.ts', () => ({
  fleetIdsByAccount: () => Promise.resolve(new Map()),
}));
// The client components have their own specs; the page's part is what it hands them.
vi.mock('../../../src/couriers/roster-table.tsx', () => ({
  RosterTable: ({
    rows,
    can,
    showPing,
    emptyBody,
  }: {
    readonly rows: readonly { readonly id: string; readonly name: string; readonly tag: string }[];
    readonly can: { readonly message: boolean; readonly forceOffline: boolean };
    readonly showPing: boolean;
    readonly emptyBody: string;
  }) => (
    <div>
      {rows.length === 0 ? <p>{emptyBody}</p> : null}
      {showPing ? <span>ping column</span> : null}
      {can.message ? <button type="button">Message ticked couriers…</button> : null}
      {can.forceOffline ? <button type="button">Force offline…</button> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <a href={`/couriers/${row.id}`}>{row.name}</a> {row.tag}
          </li>
        ))}
      </ul>
    </div>
  ),
}));
// Server components that read their own messages (async) are covered by their own specs.
vi.mock('../../../src/ops/no-access.tsx', () => ({
  NoAccess: ({ scope }: { readonly scope: string }) => <h1>no access: {scope}</h1>,
}));
vi.mock('../../../src/couriers/couriers-table.tsx', () => ({
  CouriersTable: ({ page }: { readonly page: { readonly items: readonly unknown[] } }) => (
    <p>accounts: {page.items.length}</p>
  ),
}));
vi.mock('../../../src/fleet/expiring-table.tsx', () => ({
  ExpiringTable: ({ documents }: { readonly documents: readonly unknown[] }) => (
    <p>expiring: {documents.length}</p>
  ),
}));
vi.mock('../../../src/couriers/invite-bulk-button.tsx', () => ({
  InviteBulkButton: () => <button type="button">Invite couriers</button>,
}));
vi.mock('../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({
    children,
    activeId,
  }: {
    readonly children: ReactNode;
    readonly activeId: string;
  }) => <main data-active={activeId}>{children}</main>,
}));

import CouriersPage from './page.tsx';

const ID = '0190a000-0000-7000-8000-000000000009';
const ID_B = '0190a000-0000-7000-8000-00000000000a';
const FLEET = 'fleet.courier.view';
const ACCOUNTS = 'identity.courier-account.view';
const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'c',
});
const courier = (over: Partial<CourierSummary> = {}): CourierSummary => ({
  id: ID,
  accountId: 'acc-1',
  activeDeliveryId: null,
  status: 'active',
  employmentType: 'employee',
  coldChainCapable: false,
  taxRegistered: true,
  serviceAreaCode: 'inner',
  shift: 'online',
  createdAt: '2026-01-01T00:00:00.000Z',
  activeVehicles: 1,
  documentsToReview: 0,
  idleSince: new Date(Date.now() - 12 * 60_000).toISOString(),
  ...over,
});

async function show(query: Record<string, string | string[] | undefined> = {}) {
  render(await CouriersPage({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ kind: 'ok', session: session([FLEET]) });
  mocks.sample.mockResolvedValue({ rows: [courier()], complete: true, ok: true });
  mocks.pings.mockResolvedValue(null);
  mocks.get.mockResolvedValue({ kind: 'ok', body: { items: [courier()], next: null } });
});
afterEach(cleanup);

describe('couriers roster page', () => {
  it('shows the no-access state and reads nothing without either key', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([]) });
    await show();
    expect(screen.getByText('no access: couriers')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.sample).not.toHaveBeenCalled();
  });

  it('opens on Online now, with counts, asking the API for active couriers by presence', async () => {
    await show();
    expect(mocks.get).toHaveBeenCalledWith(
      'fleet/admin/couriers?status=active&presence=online&limit=50',
    );
    const tabs = screen.getByRole('navigation', { name: 'Courier views' });
    expect(
      within(tabs).getByRole('link', { name: 'Online now (1)' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(within(tabs).getByRole('link', { name: 'Idle (1)' }).getAttribute('href')).toBe(
      '/couriers?tab=idle',
    );
    expect(within(tabs).queryByRole('link', { name: /Accounts and invitations/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Noor Haddad' }).getAttribute('href')).toBe(
      `/couriers/${ID}`,
    );
    expect(screen.getByText(/idle/)).toBeTruthy();
  });

  it('hides the ping column without tracking and shows it with the ages', async () => {
    await show();
    expect(screen.queryByText('ping column')).toBeNull();
    cleanup();
    mocks.pings.mockResolvedValue(new Map([['acc-1', 9]]));
    await show();
    expect(screen.getByText('ping column')).toBeTruthy();
  });

  it('filters by service area and keeps the tab and the cursor out of other tabs', async () => {
    await show({ tab: 'applicants', area: 'inner', after: ID_B });
    expect(mocks.get).toHaveBeenCalledWith(
      `fleet/admin/couriers?status=applicant&serviceArea=inner&limit=50&after=${ID_B}`,
    );
    expect(screen.getByLabelText('Service area')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'First page' }).getAttribute('href')).toBe(
      '/couriers?tab=applicants&area=inner',
    );
  });

  it('ignores a service area or a status that is not valid', async () => {
    await show({ tab: 'all', area: 'North; drop', status: 'nonsense' });
    expect(mocks.get).toHaveBeenCalledWith('fleet/admin/couriers?limit=50');
  });

  it('links the next page with the cursor the API sent', async () => {
    mocks.get.mockResolvedValue({ kind: 'ok', body: { items: [courier()], next: ID_B } });
    await show({ tab: 'busy' });
    expect(screen.getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      `/couriers?tab=busy&after=${ID_B}`,
    );
  });

  it('shows the empty state of the tab', async () => {
    mocks.get.mockResolvedValue({ kind: 'ok', body: { items: [], next: null } });
    await show({ tab: 'idle' });
    expect(screen.getByText('No online courier is free right now.')).toBeTruthy();
  });

  it('shows a load error, and sends a rejected session to the session-ended page', async () => {
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await show();
    expect(await screen.findByRole('alert')).toBeTruthy();
    cleanup();
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(show()).rejects.toThrow('redirect:/session-ended');
  });

  it('lists the couriers with documents to review, and the documents expiring, on its tab', async () => {
    mocks.sample.mockResolvedValue({
      rows: [courier(), courier({ id: ID_B, accountId: 'acc-2', documentsToReview: 3 })],
      complete: true,
      ok: true,
    });
    mocks.get.mockResolvedValue({ kind: 'ok', body: { items: [], next: null } });
    await show({ tab: 'documents' });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(String(mocks.get.mock.calls[0]?.[0])).toMatch(
      /^fleet\/admin\/documents\/expiring\?limit=50&before=/,
    );
    expect(screen.getByRole('heading', { name: 'Couriers with documents to review' })).toBeTruthy();
    // Only the courier with a document waiting is listed; without a name the short id shows.
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /^Courier / }).getAttribute('href')).toBe(
      `/couriers/${ID_B}`,
    );
    expect(screen.getByRole('heading', { name: 'Documents expiring soon' })).toBeTruthy();
    expect(screen.getByText('expiring: 0')).toBeTruthy();
  });

  it('offers the bulk actions and the invite button only with their keys', async () => {
    await show();
    expect(screen.queryByRole('button', { name: 'Invite couriers' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([FLEET, 'fleet.courier.message', 'identity.courier-account.invite']),
    });
    await show();
    expect(screen.getByRole('button', { name: 'Invite couriers' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Message ticked couriers…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Force offline…' })).toBeNull();
  });

  it('keeps the accounts and invitations list for a session with only the identity key', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([ACCOUNTS]) });
    mocks.get.mockResolvedValue({ kind: 'ok', body: { items: [], next: null } });
    await show({ tab: 'online' });
    expect(mocks.get).toHaveBeenCalledWith('identity/admin/couriers');
    expect(mocks.sample).not.toHaveBeenCalled();
    expect(screen.getByText('accounts: 0')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Online now/ })).toBeNull();
  });
});

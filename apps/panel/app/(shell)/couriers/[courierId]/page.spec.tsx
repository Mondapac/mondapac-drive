// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { FleetCourier } from '../../../../src/fleet/types.ts';
import type { AdminSession } from '../../../../src/server/session.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getTimeZone: () => Promise.resolve('Australia/Brisbane'),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/deliveries/names.ts', () => ({
  namesFor: () =>
    Promise.resolve({
      merchants: new Map(),
      couriers: new Map([['acc-1', 'Noor Haddad']]),
      activeCouriers: [],
    }),
}));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));
// Async server components with their own messages are covered by their own specs.
vi.mock('../../../../src/ops/no-access.tsx', () => ({
  NoAccess: ({ scope }: { readonly scope: string }) => <h1>no access: {scope}</h1>,
}));
vi.mock('../../../../src/couriers/row-tag-badge.tsx', () => ({
  RowTagBadge: ({ tag }: { readonly tag: string }) => <span>tag {tag}</span>,
}));
vi.mock('../../../../src/couriers/profile-parts.tsx', () => ({
  MessageButton: () => <button type="button">Message</button>,
  ForceOfflineButton: () => <button type="button">Force offline…</button>,
  MessagesList: ({ list }: { readonly list: { readonly items: readonly unknown[] } }) => (
    <p>messages: {list.items.length}</p>
  ),
  NowAndDetails: () => <p>now and details</p>,
  PerformanceView: ({ performance }: { readonly performance: { readonly days: number } }) => (
    <p>performance {performance.days} days</p>
  ),
  CourierWeek: () => <p>courier week</p>,
}));
vi.mock('../../../../src/fleet/courier-view.tsx', () => ({
  CourierView: ({ show }: { readonly show: readonly string[] }) => (
    <p>courier view: {show.join()}</p>
  ),
  StandingActions: () => <button type="button">Suspend…</button>,
}));
vi.mock('../../../../src/deliveries/deliveries-table.tsx', () => ({
  DeliveriesTable: ({ items }: { readonly items: readonly unknown[] }) => (
    <p>deliveries: {items.length}</p>
  ),
}));
vi.mock('../../../../src/payouts/balance-view.tsx', () => ({ BalanceView: () => <p>balance</p> }));
vi.mock('../../../../src/payouts/lines-table.tsx', () => ({
  LinesTable: ({ canSettle }: { readonly canSettle: boolean }) => (
    <p>lines settle={String(canSettle)}</p>
  ),
}));

import CourierProfilePage from './page.tsx';

const ID = '0190a000-0000-7000-8000-000000000009';
const OLDER = '0190a000-0000-7000-8000-00000000000a';
const VIEW = 'fleet.courier.view';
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
const courier = (over: Partial<FleetCourier> = {}): FleetCourier => ({
  id: ID,
  accountId: 'acc-1',
  activeDeliveryId: null,
  status: 'active',
  employmentType: 'employee',
  coldChainCapable: true,
  taxRegistered: true,
  serviceAreaCode: 'inner',
  shift: 'online',
  idleSince: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  vehicles: [
    {
      id: 'v1',
      type: 'van',
      plate: '123ABC',
      maxWeightGrams: 1,
      maxVolumeLitres: 1,
      coldBox: 'none',
      active: true,
    },
  ],
  documents: [],
  ...over,
});

function answers(map: Record<string, unknown>) {
  mocks.get.mockImplementation((path: string) => {
    const hit = Object.entries(map).find(([prefix]) => path.startsWith(prefix));
    return Promise.resolve(hit === undefined ? { kind: 'unavailable' } : hit[1]);
  });
}
const ok = (body: unknown) => ({ kind: 'ok', body });

async function show(query: Record<string, string | undefined> = {}, id: string = ID) {
  render(
    await CourierProfilePage({
      params: Promise.resolve({ courierId: id }),
      searchParams: Promise.resolve(query),
    }),
  );
}
const tabs = () =>
  within(screen.getByRole('navigation', { name: 'Courier sections' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ kind: 'ok', session: session([VIEW]) });
  answers({
    [`fleet/admin/couriers/${ID}/performance`]: ok({ days: 7 }),
    [`fleet/admin/couriers/${ID}/messages`]: ok({ items: [{ id: 'm', text: 'Hi', sentAt: 'x' }] }),
    [`fleet/admin/couriers/${ID}`]: ok(courier()),
    'delivery/admin/deliveries': ok({ items: [{}, {}], next: OLDER }),
    'payouts/admin/couriers': ok({}),
    'payouts/admin/lines': ok({ lines: [], next: null }),
    'fleet/admin/shift-plans': ok({ week: '2026-12-14', shifts: [] }),
  });
});
afterEach(cleanup);

describe('courier profile page', () => {
  it('is not found for a malformed or unknown id', async () => {
    await expect(show({}, 'nope')).rejects.toThrow('not-found');
    mocks.get.mockResolvedValue({ kind: 'not-found' });
    await expect(show()).rejects.toThrow('not-found');
  });

  it('shows the no-access state and reads nothing without fleet.courier.view', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([]) });
    await show();
    expect(screen.getByText('no access: courier-profile')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('sends a rejected session to the session-ended page', async () => {
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(show()).rejects.toThrow('redirect:/session-ended');
  });

  it('shows the header with name, tag, terms, vehicle and area, and the tabs the keys allow', async () => {
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Noor Haddad');
    expect(screen.getByText('tag idle')).toBeTruthy();
    expect(screen.getByText(/Employee, Van 123ABC, inner/)).toBeTruthy();
    // Messages only with fleet.courier.message (message text is free text).
    expect(tabs()).toEqual(['Overview', 'Documents', 'Vehicles', 'Shifts']);
    // Without the other keys: no actions either.
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('adds the Deliveries and Payouts tabs with their keys, and the actions with theirs', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([
        VIEW,
        'delivery.delivery.view',
        'payouts.ledger.view',
        'fleet.courier.message',
        'fleet.courier.decide',
      ]),
    });
    await show();
    expect(tabs()).toEqual([
      'Overview',
      'Deliveries',
      'Documents',
      'Vehicles',
      'Payouts',
      'Messages',
      'Shifts',
    ]);
    expect(screen.getByRole('button', { name: 'Message' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Force offline…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Suspend…' })).toBeTruthy();
  });

  it('offers no message or force offline for an offline or applicant courier', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([VIEW, 'fleet.courier.message', 'fleet.courier.decide']),
    });
    answers({ [`fleet/admin/couriers/${ID}`]: ok(courier({ shift: 'offline' })) });
    await show();
    expect(screen.getByRole('button', { name: 'Message' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Force offline…' })).toBeNull();
    cleanup();
    answers({
      [`fleet/admin/couriers/${ID}`]: ok(courier({ status: 'applicant', shift: 'offline' })),
    });
    await show();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
    expect(screen.getByText('tag applicant')).toBeTruthy();
  });

  it('reads 7 days of performance by default and 30 when asked', async () => {
    await show();
    expect(mocks.get).toHaveBeenCalledWith(`fleet/admin/couriers/${ID}/performance?days=7`);
    expect(screen.getByText('performance 7 days')).toBeTruthy();
    cleanup();
    await show({ days: '30' });
    expect(mocks.get).toHaveBeenCalledWith(`fleet/admin/couriers/${ID}/performance?days=30`);
  });

  it('shows a load error on the overview when performance cannot be read', async () => {
    answers({
      [`fleet/admin/couriers/${ID}/performance`]: { kind: 'unavailable' },
      [`fleet/admin/couriers/${ID}`]: ok(courier()),
    });
    await show();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('now and details')).toBeTruthy();
  });

  it('reads deliveries by the identity account id, and pages older ones', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([VIEW, 'delivery.delivery.view']),
    });
    await show({ tab: 'deliveries', before: OLDER });
    expect(mocks.get).toHaveBeenCalledWith(
      `delivery/admin/deliveries?courierId=acc-1&limit=50&before=${OLDER}`,
    );
    expect(screen.getByText('deliveries: 2')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Older deliveries' }).getAttribute('href')).toBe(
      `/couriers/${ID}?tab=deliveries&before=${OLDER}`,
    );
  });

  it('falls back to the overview for a tab the session may not see', async () => {
    await show({ tab: 'payouts' });
    expect(screen.getByText('performance 7 days')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringContaining('payouts/'));
  });

  it('shows payouts: the balance and the lines of this courier, settle only with its key', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([VIEW, 'payouts.ledger.view']),
    });
    await show({ tab: 'payouts' });
    expect(mocks.get).toHaveBeenCalledWith('payouts/admin/couriers/acc-1/balance?limit=20');
    const asked = (mocks.get.mock.calls as readonly (readonly unknown[])[]).map((call) =>
      String(call[0]),
    );
    expect(asked.find((path) => path.startsWith('payouts/admin/lines'))).toContain(
      'courierId=acc-1',
    );
    expect(screen.getByText('balance')).toBeTruthy();
    expect(screen.getByText('lines settle=false')).toBeTruthy();
  });

  it('lists the messages sent, with the send button, only for a holder of the key', async () => {
    await show({ tab: 'messages' });
    expect(screen.queryByText('messages: 1')).toBeNull();
    cleanup();
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session([VIEW, 'fleet.courier.message']),
    });
    await show({ tab: 'messages' });
    expect(screen.getByText('messages: 1')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Message' })).toHaveLength(1);
  });

  it('shows documents and vehicles through the fleet view, one part each', async () => {
    await show({ tab: 'documents' });
    expect(screen.getByText('courier view: documents')).toBeTruthy();
    cleanup();
    await show({ tab: 'vehicles' });
    expect(screen.getByText('courier view: vehicles')).toBeTruthy();
  });

  it('shows the week for an employed courier and "chooses their own hours" for a gig courier', async () => {
    await show({ tab: 'shifts' });
    expect(screen.getByText('courier week')).toBeTruthy();
    cleanup();
    answers({ [`fleet/admin/couriers/${ID}`]: ok(courier({ employmentType: 'contractor' })) });
    await show({ tab: 'shifts' });
    expect(screen.getByText('Chooses their own hours')).toBeTruthy();
  });
});

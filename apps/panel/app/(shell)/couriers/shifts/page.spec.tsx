// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { ShiftPlanWeek } from '../../../../src/couriers/types.ts';
import type { AdminSession } from '../../../../src/server/session.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/deliveries/names.ts', () => ({
  namesFor: () =>
    Promise.resolve({ merchants: new Map(), couriers: new Map(), activeCouriers: [] }),
}));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({
    children,
    activeId,
  }: {
    readonly children: ReactNode;
    readonly activeId: string;
  }) => <main data-active={activeId}>{children}</main>,
}));
vi.mock('../../../../src/ops/no-access.tsx', () => ({
  NoAccess: ({ scope }: { readonly scope: string }) => <h1>no access: {scope}</h1>,
}));
vi.mock('../../../../src/forecast/gap-strip.tsx', () => ({ ForecastGapStrip: () => null }));
vi.mock('../../../../src/couriers/shifts/shift-grid.tsx', () => ({
  ShiftGrid: (props: {
    readonly plan: ShiftPlanWeek;
    readonly canManage: boolean;
    readonly previousWeek: string;
    readonly areas: readonly string[];
    readonly initialDay: number;
  }) => (
    <p>
      grid {props.plan.week} manage={String(props.canManage)} previous={props.previousWeek} areas=
      {props.areas.join()} day={props.initialDay}
    </p>
  ),
}));

import ShiftPlansPage from './page.tsx';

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
const plan = (over: Partial<ShiftPlanWeek> = {}): ShiftPlanWeek => ({
  week: '2026-12-14',
  timeZone: 'Australia/Brisbane',
  days: [
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
  ],
  publishedAt: null,
  changedSincePublish: false,
  past: false,
  shifts: [],
  couriers: [
    { courierId: 'c1', accountId: 'a1', serviceAreaCode: 'inner', vehicles: [] },
    { courierId: 'c2', accountId: 'a2', serviceAreaCode: 'north', vehicles: [] },
  ],
  coverage: [],
  ...over,
});

async function show(query: Record<string, string | undefined> = {}) {
  render(await ShiftPlansPage({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ kind: 'ok', session: session(['fleet.courier.view']) });
  mocks.get.mockResolvedValue({ kind: 'ok', body: plan() });
});
afterEach(cleanup);

describe('shift plans page', () => {
  it('shows the no-access state without fleet.courier.view and reads nothing', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([]) });
    await show();
    expect(screen.getByText('no access: shift-plans')).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads this week by default and offers read-only without the manage key', async () => {
    await show();
    expect(mocks.get).toHaveBeenCalledWith('fleet/admin/shift-plans');
    expect(
      screen.getByText(/grid 2026-12-14 manage=false previous=2026-12-07 areas=inner,north/),
    ).toBeTruthy();
    expect(screen.getByText('Week of Mon, 14 Dec')).toBeTruthy();
  });

  it('passes the manage key through', async () => {
    mocks.session.mockResolvedValue({
      kind: 'ok',
      session: session(['fleet.courier.view', 'fleet.shift-plan.manage']),
    });
    await show();
    expect(screen.getByText(/manage=true/)).toBeTruthy();
  });

  it('links the previous, this and next week, keeping the service area', async () => {
    await show({ week: '2026-12-14', serviceArea: 'inner' });
    expect(mocks.get).toHaveBeenCalledWith(
      'fleet/admin/shift-plans?week=2026-12-14&serviceArea=inner',
    );
    // The area list comes from the unfiltered week, so the filter keeps its own options.
    expect(mocks.get).toHaveBeenCalledWith('fleet/admin/shift-plans?week=2026-12-14');
    expect(screen.getByRole('link', { name: 'Previous week' }).getAttribute('href')).toBe(
      '/couriers/shifts?week=2026-12-07&serviceArea=inner',
    );
    expect(screen.getByRole('link', { name: 'Next week' }).getAttribute('href')).toBe(
      '/couriers/shifts?week=2026-12-21&serviceArea=inner',
    );
    expect(screen.getByRole('link', { name: 'This week' }).getAttribute('href')).toBe(
      '/couriers/shifts?serviceArea=inner',
    );
    expect(screen.getByLabelText('Service area')).toBeTruthy();
  });

  it('drops a week that is not a Monday and an area that is not a code', async () => {
    await show({ week: '2026-12-15', serviceArea: 'Inner; x' });
    expect(mocks.get).toHaveBeenCalledWith('fleet/admin/shift-plans');
  });

  it('shows a load error when the plan cannot be read, and redirects a rejected session', async () => {
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await show();
    expect(screen.getByRole('alert')).toBeTruthy();
    cleanup();
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(show()).rejects.toThrow('redirect:/session-ended');
  });
});

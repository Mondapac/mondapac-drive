// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { NoticeProvider } from '../../ops/notice.tsx';
import type { ShiftPlanWeek } from '../types.ts';
import { ShiftGrid } from './shift-grid.tsx';

const call = vi.mocked(callApi);
const NOOR = '0190a000-0000-7000-8000-0000000000a1';
const NOOR_ACCOUNT = '0190a000-0000-7000-8000-0000000000e1';
const SHIFT = '0190a000-0000-7000-8000-0000000000f1';
const VAN = '0190a000-0000-7000-8000-0000000000d1';
const DAYS = [
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
  '2026-12-17',
  '2026-12-18',
  '2026-12-19',
  '2026-12-20',
];

const plan = (over: Partial<ShiftPlanWeek> = {}): ShiftPlanWeek => ({
  week: '2026-12-14',
  timeZone: 'Australia/Brisbane',
  days: DAYS,
  publishedAt: '2026-12-10T01:00:00.000Z',
  changedSincePublish: true,
  past: false,
  shifts: [
    {
      id: SHIFT,
      courierId: NOOR,
      accountId: NOOR_ACCOUNT,
      date: '2026-12-15',
      start: '08:00',
      minutes: 480,
      serviceAreaCode: 'inner',
      vehicleId: null,
    },
  ],
  couriers: [
    {
      courierId: NOOR,
      accountId: NOOR_ACCOUNT,
      serviceAreaCode: 'inner',
      vehicles: [{ id: VAN, type: 'van', plate: '123ABC', coldBox: 'none' }],
    },
  ],
  coverage: DAYS.map((date) => ({
    date,
    hours: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      planned: date === '2026-12-14' && hour === 9 ? 3 : 0,
      expected: date === '2026-12-14' && hour === 9 ? 4.5 : 0,
    })),
  })),
  ...over,
});

function show(over: { plan?: ShiftPlanWeek; canManage?: boolean; initialDay?: number } = {}) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>
        <ShiftGrid
          plan={over.plan ?? plan()}
          names={{ [NOOR_ACCOUNT]: 'Noor Haddad' }}
          areas={['inner', 'north']}
          csrfToken="csrf-1"
          canManage={over.canManage ?? true}
          previousWeek="2026-12-07"
          initialDay={over.initialDay ?? 0}
        />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('shift plan grid', () => {
  it('shows couriers by day with the planned shift, the publish status and the unpublished change', () => {
    show();
    expect(screen.getByRole('link', { name: 'Noor Haddad' }).getAttribute('href')).toBe(
      `/couriers/${NOOR}`,
    );
    expect(
      screen.getByRole('button', {
        name: /Noor Haddad on Tuesday 15 December, 8:00 am to 4:00 pm/i,
      }),
    ).toBeTruthy();
    expect(screen.getByText(/Published to couriers/)).toBeTruthy();
    expect(screen.getByText('Changes not yet published')).toBeTruthy();
  });

  it('says a week was never published', () => {
    show({ plan: plan({ publishedAt: null }) });
    expect(screen.getByText('This week has not been published to couriers.')).toBeTruthy();
  });

  it('sets a shift with a PUT of the body the contract takes', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add a shift for Noor Haddad on Monday/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Start'), { target: { value: '09:30' } });
    fireEvent.change(within(dialog).getByLabelText('Length'), { target: { value: '360' } });
    fireEvent.change(within(dialog).getByLabelText('Service area'), { target: { value: 'north' } });
    fireEvent.change(within(dialog).getByLabelText('Vehicle'), { target: { value: VAN } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save shift' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'fleet/admin/shift-plans/shifts',
      {
        courierId: NOOR,
        date: '2026-12-14',
        start: '09:30',
        minutes: 360,
        serviceAreaCode: 'north',
        vehicleId: VAN,
      },
      'csrf-1',
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(screen.getByText(/Shift saved for Noor Haddad/)).toBeTruthy();
  });

  it('refuses a shift that would pass midnight before sending it', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add a shift for Noor Haddad on Monday/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Start'), { target: { value: '20:00' } });
    fireEvent.change(within(dialog).getByLabelText('Length'), { target: { value: '480' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save shift' }));
    expect(
      within(dialog).getByText(/quarter hour that lets the shift end by midnight/),
    ).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('removes a planned shift when it is made a day off', async () => {
    call.mockResolvedValue({ ok: true, status: 204, body: null });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Noor Haddad on Tuesday 15 December/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Day off' }));
    expect(within(dialog).queryByLabelText('Start')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save shift' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `fleet/admin/shift-plans/shifts/${SHIFT}/remove`,
      {},
      'csrf-1',
    );
  });

  it('says why the API refused, in words', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'fleet.shift-plan.not-employed' },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add a shift for Noor Haddad on Monday/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save shift' }));
    await waitFor(() =>
      expect(screen.getByText(/Only employed couriers have a plan/)).toBeTruthy(),
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('copies last week into this one and reports copied and skipped', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { copied: 5, skipped: 2 } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Copy last week' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'fleet/admin/shift-plans/copy',
      { from: '2026-12-07', to: '2026-12-14' },
      'csrf-1',
    );
    await waitFor(() => expect(screen.getByText(/5 shifts added, 2 skipped/)).toBeTruthy());
  });

  it('publishes the week and tells how many couriers see it', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { week: '2026-12-14', publishedAt: '2026-12-12T00:00:00.000Z', couriers: 1 },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Publish to couriers' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'fleet/admin/shift-plans/publish',
      { week: '2026-12-14' },
      'csrf-1',
    );
    await waitFor(() => expect(screen.getByText(/1 courier sees the plan/)).toBeTruthy());
  });

  it('is read-only once the week has ended: no cells to press, no copy or publish', () => {
    show({ plan: plan({ past: true }) });
    expect(screen.getByText(/This week has ended/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add a shift|Change shift/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish to couriers' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy last week' })).toBeNull();
    expect(screen.getByText('8:00 am to 4:00 pm')).toBeTruthy();
  });

  it('is read-only without the manage key', () => {
    show({ canManage: false });
    expect(screen.getByText('You can see the plan but not change it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add a shift|Change shift/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish to couriers' })).toBeNull();
  });

  it('shows an empty state when there are no employed couriers', () => {
    show({ plan: plan({ couriers: [], shifts: [] }) });
    expect(screen.getByText('No employed couriers')).toBeTruthy();
  });
});

describe('coverage', () => {
  it('draws the chosen day with its figures also as a table, and switches day', () => {
    show();
    const chart = screen.getByRole('img', { name: /Bar chart for Monday 14 December/ });
    expect(chart).toBeTruthy();
    const table = screen.getByRole('table', { name: /Coverage on Monday 14 December/ });
    const nine = within(table).getByRole('row', { name: /9 am/ });
    expect(
      within(nine)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3', '4.5']);
    fireEvent.click(
      screen.getByRole('button', { name: 'Show coverage for Wednesday 16 December' }),
    );
    expect(
      screen.getByText('No couriers planned and no deliveries expected on this day.'),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Show coverage for Wednesday 16 December' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });
});

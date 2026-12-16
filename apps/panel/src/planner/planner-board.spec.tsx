// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import type { PlannerDay, Route } from './model.ts';
import { PlannerBoard, type PlannerBoardProps } from './planner-board.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const POINT = { lat: -27.47, lng: 153.02 };
const WINDOW = { start: '2026-12-13T23:00:00.000Z', end: '2026-12-14T02:00:00.000Z' };
const ANA = id(900);

const parcel = (n: number) => ({
  deliveryId: id(n),
  serviceArea: 'area-1',
  pickup: POINT,
  dropoff: POINT,
  minimumVehicle: 'car' as const,
  weightGrams: 2500,
  volumeLitres: 12,
  temperature: 'chilled' as const,
  window: WINDOW,
});

function route(n: number, stopIds: number[], over: Partial<Route> = {}): Route {
  return {
    id: id(100 + n),
    serviceArea: 'area-1',
    date: '2026-12-14',
    windowIndex: 0,
    vehicle: 'car',
    courierId: null,
    status: 'PLANNED',
    locked: false,
    pastCutOff: false,
    releasedAt: null,
    stops: stopIds.map((s) => ({ ...parcel(s), state: 'OPEN' as const })),
    visits: stopIds.flatMap((s, i) => [
      { deliveryId: id(s), kind: 'pickup' as const, at: `2026-12-13T23:${10 + i * 10}:00.000Z` },
      { deliveryId: id(s), kind: 'dropoff' as const, at: `2026-12-13T23:${15 + i * 10}:00.000Z` },
    ]),
    distanceMetres: 12300,
    minutes: 42,
    lateDeliveryIds: stopIds.length > 1 ? [id(stopIds[1] as number)] : [],
    load: { weightGrams: 5000, volumeLitres: 24, maxWeightGrams: 20000, maxVolumeLitres: 200 },
    ...over,
  };
}

function day(over: Partial<PlannerDay> = {}): PlannerDay {
  return {
    date: '2026-12-14',
    timeZone: 'Australia/Brisbane',
    serviceAreas: ['area-1'],
    rules: {
      cutOffMinutes: 120,
      maxStopsPerRoute: 8,
      serviceMinutesPerStop: 5,
      averageSpeedKmh: 30,
    },
    windows: [
      {
        index: 0,
        ...WINDOW,
        cutOffAt: '2026-12-13T21:00:00.000Z',
        pastCutOff: false,
        unplanned: [parcel(1)],
        routes: [route(1, [2, 3]), route(2, [])],
      },
    ],
    outsideWindows: [],
    truncated: false,
    ...over,
  };
}

function props(over: Partial<PlannerBoardProps> = {}): PlannerBoardProps {
  return {
    day: day(),
    area: 'area-1',
    courierNames: {},
    activeCouriers: [{ accountId: ANA, name: 'Ana Courier' }],
    can: { plan: true },
    csrfToken: 'csrf',
    ...over,
  };
}

function show(over: Partial<PlannerBoardProps> = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <NoticeProvider>
        <PlannerBoard {...props(over)} />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockReset();
  router.refresh.mockReset();
  call.mockResolvedValue({ ok: true, status: 200, body: {} });
});
afterEach(cleanup);

describe('PlannerBoard (handoff 65)', () => {
  it('shows the window in the Market zone with its cut-off, counts and capacity', () => {
    show();
    expect(screen.getByRole('heading', { name: '9:00 am to 12:00 pm' })).toBeTruthy();
    expect(screen.getByText('Open for planning')).toBeTruthy();
    expect(screen.getByText('3 booked')).toBeTruthy();
    expect(screen.getByText('2 planned')).toBeTruthy();
    expect(screen.getByText('1 unplanned')).toBeTruthy();
    expect(screen.getByText('2 routes')).toBeTruthy();
    expect(screen.getByText('16 stop places')).toBeTruthy();
    expect(screen.getByText(/Cut-off .*7:00 am/)).toBeTruthy();
  });

  it('shows stops in visit order with ETAs and flags a late one', () => {
    show();
    const list = screen.getAllByRole('list', { name: 'Stops of this route' })[0] as HTMLElement;
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain(`#${id(2).slice(-8).toUpperCase()}`);
    expect(items[0]?.textContent).toContain('Pick up 9:10 am');
    expect(items[1]?.textContent).toContain('Late');
    expect(screen.getAllByText('No courier')).toHaveLength(2);
  });

  it('moves a stop with the Move to select, posting the route and delivery', async () => {
    show();
    const select = screen.getByLabelText(`Move ${id(1).slice(-8).toUpperCase()} to`);
    fireEvent.change(select, { target: { value: id(101) } });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'dispatch/admin/planner/move',
      { deliveryId: id(1), routeId: id(101) },
      'csrf',
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it('auto-plans the window and area', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { routes: [], unplaced: [] } });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Auto-plan 9:00 am to 12:00 pm/ }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'dispatch/admin/planner/auto-plan',
      { date: '2026-12-14', windowIndex: 0, serviceArea: 'area-1' },
      'csrf',
    );
  });

  it('asks for a service area before planning', () => {
    show({ area: '' });
    expect(screen.getByText(/Choose a service area above/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Auto-plan/ }).hasAttribute('disabled')).toBe(true);
  });

  it('assigns a courier with the vehicle', async () => {
    show();
    const card = screen.getByRole('group', { name: 'Car route 1' });
    fireEvent.change(within(card).getByLabelText('Courier'), { target: { value: ANA } });
    fireEvent.change(within(card).getByLabelText('Vehicle'), { target: { value: 'van' } });
    fireEvent.click(within(card).getByRole('button', { name: /Assign courier/ }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `dispatch/admin/planner/routes/${id(101)}/courier`,
      { courierId: ANA, vehicle: 'van' },
      'csrf',
    );
  });

  it('confirms before releasing a route', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Release Car route 1/ }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Release route' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `dispatch/admin/planner/routes/${id(101)}/release`,
      {},
      'csrf',
    );
  });

  it('shows a readable notice for a refusal', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 422, code: 'route.over-capacity' },
    });
    show();
    fireEvent.change(screen.getByLabelText(`Move ${id(1).slice(-8).toUpperCase()} to`), {
      target: { value: id(101) },
    });
    expect(await screen.findByText(/does not fit this route's vehicle load/)).toBeTruthy();
  });

  it('offers no planning after the cut-off or without the plan permission', () => {
    const closed = day();
    show({
      day: {
        ...closed,
        windows: [{ ...closed.windows[0]!, pastCutOff: true }],
      },
    });
    expect(screen.getAllByText('Past cut-off').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Auto-plan/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Release/ })).toBeNull();
    expect(screen.queryByLabelText(/Move .* to/)).toBeNull();
    cleanup();
    show({ can: { plan: false } });
    expect(screen.queryByRole('button', { name: /Auto-plan/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete route/ })).toBeNull();
  });

  it('says so when a window has no deliveries or routes', () => {
    const base = day();
    show({ day: { ...base, windows: [{ ...base.windows[0]!, unplanned: [], routes: [] }] } });
    expect(screen.getByText('Every delivery of this window is on a route.')).toBeTruthy();
    expect(screen.getByText('No routes yet in this window.')).toBeTruthy();
  });
  it('shows a lock badge and locks or unlocks a route from auto-plan (package 81)', async () => {
    const base = day();
    show({
      day: {
        ...base,
        windows: [
          { ...base.windows[0]!, routes: [route(1, [2, 3], { locked: true }), route(2, [])] },
        ],
      },
    });
    const locked = screen.getByRole('group', { name: 'Car route 1' });
    expect(within(locked).getByText('Locked from auto-plan')).toBeTruthy();
    const open = screen.getByRole('group', { name: 'Car route 2' });
    expect(within(open).queryByText('Locked from auto-plan')).toBeNull();
    fireEvent.click(within(locked).getByRole('button', { name: /Unlock route Car route 1/ }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `dispatch/admin/planner/routes/${id(101)}/lock`,
        { locked: false },
        'csrf',
      ),
    );
    fireEvent.click(within(open).getByRole('button', { name: /Lock route Car route 2/ }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `dispatch/admin/planner/routes/${id(102)}/lock`,
        { locked: true },
        'csrf',
      ),
    );
  });

  it('says how many locked routes auto-plan kept', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { routes: [], unplaced: [], kept: 2 } });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Auto-plan 9:00 am to 12:00 pm/ }));
    expect(await screen.findByText(/2 locked routes were kept as they are/)).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { MapRoute } from '../live-map/map-canvas.tsx';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
// MapLibre needs WebGL; the canvas is replaced by a list of the lines it would draw.
vi.mock('../live-map/map-canvas.tsx', () => ({
  MapCanvas: (props: { routes?: readonly MapRoute[] }) => (
    <ul data-testid="canvas">
      {(props.routes ?? []).map((route) => (
        <li key={route.id}>
          {route.id}: {route.points.length} points
        </li>
      ))}
    </ul>
  ),
}));

import { callApi } from '../api/client.ts';
import type { PlannerWindow, Route } from './model.ts';
import { PlannerMap } from './planner-map.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const WINDOW = { start: '2026-12-13T23:00:00.000Z', end: '2026-12-14T02:00:00.000Z' };
const A = { lat: -27.47, lng: 153.02 };
const B = { lat: -27.48, lng: 153.03 };

function route(n: number): Route {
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
    stops: [
      {
        deliveryId: id(n),
        pickup: A,
        dropoff: B,
        minimumVehicle: 'car',
        weightGrams: 1,
        volumeLitres: 1,
        temperature: 'ambient',
        window: WINDOW,
        state: 'OPEN',
      },
    ],
    visits: [
      { deliveryId: id(n), kind: 'pickup', at: WINDOW.start },
      { deliveryId: id(n), kind: 'dropoff', at: WINDOW.start },
    ],
    distanceMetres: 1,
    minutes: 1,
    lateDeliveryIds: [],
    load: { weightGrams: 1, volumeLitres: 1, maxWeightGrams: 2, maxVolumeLitres: 2 },
  };
}

const window: PlannerWindow = {
  index: 0,
  ...WINDOW,
  cutOffAt: '2026-12-13T21:00:00.000Z',
  pastCutOff: false,
  unplanned: [],
  routes: [route(1), route(2)],
};

function show() {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PlannerMap
        window={window}
        name="9:00 am to 12:00 pm"
        map={{
          baseMap: { kind: 'style', url: 'https://tiles.example/style.json' },
          center: A,
          zoom: 11,
        }}
      />
    </NextIntlClientProvider>,
  );
  const details = screen.getByText(/Show 9:00 am to 12:00 pm on the map/).closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
}

beforeEach(() => call.mockReset());
afterEach(cleanup);

describe('PlannerMap road lines (package 81)', () => {
  it("asks each route's line once open and draws the road geometry", async () => {
    const road = [A, { lat: -27.475, lng: 153.025 }, { lat: -27.478, lng: 153.028 }, B];
    call.mockResolvedValue({ ok: true, status: 200, body: { source: 'road', points: road } });
    show();
    expect(await screen.findByText(`${id(101)}: 4 points`)).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', `dispatch/admin/planner/routes/${id(101)}/line`);
    expect(call).toHaveBeenCalledWith('GET', `dispatch/admin/planner/routes/${id(102)}/line`);
    expect(screen.queryByText(/road routing unavailable/)).toBeNull();
  });

  it('notes a straight line, and joins the stops when the line cannot be read', async () => {
    call.mockImplementation(
      (...args: unknown[]) =>
        Promise.resolve(
          String(args[1]).includes(id(101))
            ? { ok: true, status: 200, body: { source: 'straight', points: [A, B] } }
            : { ok: false, failure: { status: 503, code: 'unavailable' } },
        ) as never,
    );
    show();
    expect(await screen.findByText(/road routing unavailable/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(`${id(102)}: 2 points`)).toBeTruthy());
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  estimateBadge,
  addDays,
  clock,
  dayIn,
  dayPath,
  editable,
  etasOf,
  isDay,
  loadPercent,
  loadTone,
  moveTargets,
  orderedStops,
  planQuery,
  tomorrowIn,
  windowCounts,
  type PlannerRules,
  type PlannerWindow,
  type Route,
  type RouteStop,
  routeLine,
} from './model.ts';

// Each Market's own zone: the real AU file and the synthetic ZZ one.
const zoneOf = (file: string) =>
  (JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as { timezone: string })
    .timezone;
const MARKETS = [
  ['AU', zoneOf('../../../../config/markets/AU.json'), 'Australia/Brisbane'],
  ['ZZ', zoneOf('../../../../test/fixtures/markets/ZZ.json'), 'Pacific/Auckland'],
] as const;

const RULES: PlannerRules = {
  cutOffMinutes: 120,
  maxStopsPerRoute: 8,
  serviceMinutesPerStop: 5,
  averageSpeedKmh: 30,
};
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const POINT = { lat: -27.47, lng: 153.02 };

function stop(n: number, over: Partial<RouteStop> = {}): RouteStop {
  return {
    deliveryId: id(n),
    state: 'OPEN',
    pickup: POINT,
    dropoff: POINT,
    minimumVehicle: 'car',
    weightGrams: 1000,
    volumeLitres: 10,
    temperature: 'ambient',
    window: { start: '2026-12-13T23:00:00.000Z', end: '2026-12-14T02:00:00.000Z' },
    ...over,
  };
}

function route(n: number, stops: RouteStop[], over: Partial<Route> = {}): Route {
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
    stops,
    visits: [],
    distanceMetres: 5000,
    minutes: 30,
    lateDeliveryIds: [],
    load: { weightGrams: 0, volumeLitres: 0, maxWeightGrams: 20000, maxVolumeLitres: 200 },
    ...over,
  };
}

function window(routes: Route[], unplanned = 0, over: Partial<PlannerWindow> = {}): PlannerWindow {
  return {
    index: 0,
    start: '2026-12-13T23:00:00.000Z',
    end: '2026-12-14T02:00:00.000Z',
    cutOffAt: '2026-12-13T21:00:00.000Z',
    pastCutOff: false,
    unplanned: Array.from({ length: unplanned }, (_, n) => ({
      deliveryId: id(200 + n),
      serviceArea: 'area-1',
      pickup: POINT,
      dropoff: POINT,
      minimumVehicle: 'car' as const,
      weightGrams: 500,
      volumeLitres: 5,
      temperature: 'ambient' as const,
      window: { start: '2026-12-13T23:00:00.000Z', end: '2026-12-14T02:00:00.000Z' },
    })),
    routes,
    ...over,
  };
}

describe('planner days', () => {
  it('validates real calendar days only', () => {
    expect(isDay('2026-12-14')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('14/12/2026')).toBe(false);
  });

  it('adds days across a month and a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it.each(MARKETS)(
    '%s: tomorrow is read in the Market zone, not in UTC',
    (_name, zone, expected) => {
      expect(zone).toBe(expected);
      // 22:00 UTC on 13 Dec is already 14 Dec in Brisbane (+10) and 15 Dec in Auckland (+13).
      const now = new Date('2026-12-13T22:00:00.000Z');
      expect(dayIn(now, zone)).toBe(zone === 'Australia/Brisbane' ? '2026-12-14' : '2026-12-14');
      expect(tomorrowIn(now, zone)).toBe('2026-12-15');
      // 12:00 UTC on 13 Dec: Brisbane 22:00 on the 13th, Auckland 01:00 on the 14th.
      const noon = new Date('2026-12-13T12:00:00.000Z');
      expect(tomorrowIn(noon, zone)).toBe(
        zone === 'Australia/Brisbane' ? '2026-12-14' : '2026-12-15',
      );
    },
  );

  it('reads the query, falling back to tomorrow and to all areas', () => {
    const now = new Date('2026-12-13T12:00:00.000Z');
    expect(planQuery({ date: '2026-12-20', area: 'north' }, now, 'Australia/Brisbane')).toEqual({
      date: '2026-12-20',
      area: 'north',
    });
    expect(planQuery({ date: 'soon', area: '../x' }, now, 'Australia/Brisbane')).toEqual({
      date: '2026-12-14',
      area: '',
    });
    expect(dayPath('2026-12-14', 'a b')).toBe(
      'dispatch/admin/planner/day?date=2026-12-14&serviceArea=a%20b',
    );
    expect(dayPath('2026-12-14', '')).toBe('dispatch/admin/planner/day?date=2026-12-14');
  });
});

describe('window figures', () => {
  it.each(MARKETS)('%s: local times follow the Market zone', (_name, zone) => {
    const text = clock('2026-12-13T23:00:00.000Z', 'en-AU', zone).toLowerCase();
    // 23:00 UTC is 9:00 am in Brisbane and noon in Auckland.
    expect(text).toBe(zone === 'Australia/Brisbane' ? '9:00 am' : '12:00 pm');
  });

  it('counts booked, planned, unplanned, routes and stop places', () => {
    const w = window([route(1, [stop(1), stop(2)]), route(2, [stop(3)]), route(3, [])], 4);
    expect(windowCounts(w, RULES)).toEqual({
      booked: 7,
      planned: 3,
      unplanned: 4,
      routes: 3,
      capacity: 24,
    });
  });

  it('has no capacity without routes', () => {
    expect(windowCounts(window([], 2), RULES)).toMatchObject({ booked: 2, routes: 0, capacity: 0 });
  });
});

describe('route display rules', () => {
  it('orders stops by first visit and reads ETAs', () => {
    const r = route(1, [stop(1), stop(2)], {
      visits: [
        { deliveryId: id(2), kind: 'pickup', at: '2026-12-13T23:05:00.000Z' },
        { deliveryId: id(1), kind: 'pickup', at: '2026-12-13T23:10:00.000Z' },
        { deliveryId: id(2), kind: 'dropoff', at: '2026-12-13T23:20:00.000Z' },
      ],
    });
    expect(orderedStops(r).map((s) => s.deliveryId)).toEqual([id(2), id(1)]);
    expect(etasOf(r, id(2))).toEqual({
      pickup: '2026-12-13T23:05:00.000Z',
      dropoff: '2026-12-13T23:20:00.000Z',
    });
    expect(etasOf(r, id(1)).dropoff).toBeNull();
  });

  it('shows load percent capped at 100 and tones it', () => {
    expect(loadPercent(5000, 20000)).toBe(25);
    expect(loadPercent(30000, 20000)).toBe(100);
    expect(loadPercent(1, 0)).toBe(0);
    expect(loadTone(5000, 20000)).toBe('ok');
    expect(loadTone(18000, 20000)).toBe('attention');
    expect(loadTone(21000, 20000)).toBe('critical');
  });

  it('allows planning only for a planner, a planned route and a window before cut-off', () => {
    const r = route(1, []);
    expect(editable(r, window([r]), true)).toBe(true);
    expect(editable(r, window([r]), false)).toBe(false);
    expect(editable(r, window([r], 0, { pastCutOff: true }), true)).toBe(false);
    expect(editable({ ...r, status: 'RELEASED' }, window([r]), true)).toBe(false);
    expect(editable({ ...r, pastCutOff: true }, window([r]), true)).toBe(false);
  });

  it('offers other editable routes of the same area as move targets', () => {
    const a = route(1, [stop(1)]);
    const b = route(2, []);
    const other = route(3, [], { serviceArea: 'area-2' });
    const released = route(4, [], { status: 'RELEASED' });
    const w = window([a, b, other, released]);
    expect(moveTargets(w, { serviceArea: 'area-1' }, a.id, true).map((r) => r.id)).toEqual([b.id]);
    expect(moveTargets(w, { serviceArea: 'area-1' }, null, true)).toHaveLength(2);
    expect(moveTargets(w, { serviceArea: 'area-1' }, null, false)).toHaveLength(0);
  });
});

describe('route on the map', () => {
  it('joins the stops in visiting order and leaves out a drop-off no longer shown', () => {
    const A = { lat: -27.4, lng: 153.0 };
    const B = { lat: -27.5, lng: 153.1 };
    const C = { lat: -27.6, lng: 153.2 };
    const r = route(
      1,
      [stop(1, { pickup: A, dropoff: B }), stop(2, { pickup: A, dropoff: null })],
      {
        visits: [
          { deliveryId: id(1), kind: 'pickup', at: '2026-12-13T23:00:00.000Z' },
          { deliveryId: id(2), kind: 'pickup', at: '2026-12-13T23:01:00.000Z' },
          { deliveryId: id(2), kind: 'dropoff', at: '2026-12-13T23:10:00.000Z' },
          { deliveryId: id(1), kind: 'dropoff', at: '2026-12-13T23:20:00.000Z' },
          { deliveryId: id(9), kind: 'dropoff', at: '2026-12-13T23:30:00.000Z' },
        ],
      },
    );
    expect(routeLine(r)).toEqual([A, A, B]);
    expect(routeLine(route(2, [stop(3, { dropoff: C })]))).toEqual([]);
  });
});

describe('estimateBadge (handoff 83)', () => {
  const shadow = { minutes: 40, distanceMetres: 9000, lateDeliveryIds: [], savedMinutes: 6 };
  it('shows nothing while the road matrix is off or unknown', () => {
    expect(estimateBadge({ estimateSource: 'road' }, 'off')).toBeNull();
    expect(estimateBadge({ estimateSource: 'road' }, undefined)).toBeNull();
  });
  it('shows the source, straight for an older API, and the shadow estimate', () => {
    expect(estimateBadge({ estimateSource: 'road', shadow: null }, 'on')).toEqual({
      source: 'road',
      shadow: null,
    });
    expect(estimateBadge({}, 'on')).toEqual({ source: 'straight', shadow: null });
    expect(estimateBadge({ estimateSource: 'straight', shadow }, 'shadow')).toEqual({
      source: 'straight',
      shadow,
    });
  });
});

import { geoPoint, Temporal, uuidV7, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  AU,
  plannerSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../test/support/dispatch-markets';
import { holdForRoute, openDispatchJob, releaseHold, sweep, assignManually } from './dispatch-job';
import { VEHICLE_TYPES } from './courier';
import { DispatchDomainError } from './errors';
import {
  addStop,
  assignRouteCourier,
  editedByHand,
  followStop,
  isReplannable,
  planRoute,
  releaseRoute,
  removeStop,
  reportOf,
  routePoints,
  setRouteLock,
  type DispatchRoute,
} from './route';
import {
  autoPlan,
  estimateRoute,
  keepsPrecedence,
  orderVisits,
  smallestVehicleFor,
  windowOf,
  windowsOn,
  type PlanParcel,
} from './route-planning';

const deliveryId = (n: number): Id<'Delivery'> => {
  const bytes = new Uint8Array(10);
  bytes[9] = n;
  return uuidV7(1_790_000_000_000, bytes) as Id<'Delivery'>;
};
const courier = uuidV7(1_800_000_000_000, new Uint8Array(10)) as Id<'Courier'>;
const routeId = uuidV7(1_810_000_000_000, new Uint8Array(10)) as Id<'DispatchRoute'>;

const refusal = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof DispatchDomainError) return error.code;
    throw error;
  }
  return 'none';
};

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('routes and the planner in %s (handoff 65)', (_code, marketId: MarketId) => {
  const settings = plannerSettings.get(marketId);
  // AU offers every vehicle; ZZ only a motorbike and a van, the motorbike without cold.
  const offered = VEHICLE_TYPES.filter((type) => settings.vehicles[type] !== undefined);
  const small = offered[0]!;
  const big = offered[offered.length - 1]!;
  const smallLimits = settings.vehicles[small]!;
  const date = Temporal.PlainDate.from('2026-12-15');
  const windows = windowsOn(date, settings);
  const first = windows[0]!;
  // Planning happens the day before: well before any cut-off.
  const now = first.start.subtract({ hours: 20 });

  /** A parcel of the first window, its drop-off `n` hundred metres east of the pickup. */
  const parcel = (n: number, overrides: Partial<PlanParcel> = {}): PlanParcel => ({
    deliveryId: deliveryId(n),
    serviceAreaCode: 'area-1',
    pickup: geoPoint(-27.47, 153.02),
    dropoff: geoPoint(-27.47, 153.02 + n * 0.001),
    minimumVehicle: small,
    weightGrams: 1000,
    volumeLitres: 5,
    temperature: 'ambient',
    window: { start: first.start, end: first.end },
    ...overrides,
  });

  const planned = (parcels: PlanParcel[], vehicle?: DispatchRoute['vehicle']) =>
    planRoute(
      {
        id: routeId,
        marketId,
        serviceAreaCode: 'area-1',
        date,
        window: first,
        ...(vehicle === undefined ? {} : { vehicle }),
        parcels,
      },
      now,
      settings,
    );

  describe('windows', () => {
    it("lays the Market's windows on the local day, each with its cut-off", () => {
      expect(windows).toHaveLength(settings.windows.length);
      const local = first.start.toZonedDateTimeISO(settings.timeZone);
      expect(local.toPlainDate().equals(date)).toBe(true);
      expect(
        `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
      ).toBe(settings.windows[0]!.start);
      expect(first.cutOffAt.equals(first.start.subtract({ minutes: settings.cutOffMinutes }))).toBe(
        true,
      );
    });

    it('places a delivery in the window its own window starts in, or none', () => {
      expect(windowOf(first.start.add({ minutes: 30 }), settings)?.window.index).toBe(0);
      expect(windowOf(windows[1]!.start, settings)?.window.index).toBe(1);
      const lastEnd = windows[windows.length - 1]!.end;
      expect(windowOf(lastEnd.add({ minutes: 1 }), settings)).toBeUndefined();
    });
  });

  describe('visit order', () => {
    it('visits every pickup before its drop-off and shortens a zig-zag', () => {
      const parcels = [parcel(5), parcel(1), parcel(3), parcel(2), parcel(4)];
      const visits = orderVisits(parcels);
      expect(visits).toHaveLength(10);
      expect(keepsPrecedence(visits)).toBe(true);
      const drops = visits.filter((v) => v.kind === 'dropoff').map((v) => v.deliveryId);
      // One shared pickup: the drop-offs then run outwards, nearest first.
      expect(drops).toEqual([1, 2, 3, 4, 5].map(deliveryId));
    });

    it('handles pickups at different sellers', () => {
      const parcels = [
        parcel(1, { pickup: geoPoint(-27.5, 153.0), dropoff: geoPoint(-27.5, 153.05) }),
        parcel(2, { pickup: geoPoint(-27.5, 153.04), dropoff: geoPoint(-27.5, 153.01) }),
      ];
      const visits = orderVisits(parcels);
      expect(keepsPrecedence(visits)).toBe(true);
      expect(orderVisits(parcels)).toEqual(visits);
    });

    it('estimates times and flags a drop-off after its window', () => {
      const parcels = [parcel(1), parcel(2, { window: { start: first.start, end: first.start } })];
      const estimate = estimateRoute(parcels, orderVisits(parcels), first.start, settings);
      expect(estimate.visits[0]!.at.equals(first.start)).toBe(true);
      expect(estimate.minutes).toBeGreaterThanOrEqual(3 * settings.serviceMinutesPerStop);
      expect(estimate.lateDeliveryIds).toEqual([deliveryId(2)]);
    });
  });

  describe('vehicles and auto-plan', () => {
    it('picks the smallest vehicle that carries the parcels together and keeps their cold', () => {
      expect(smallestVehicleFor([parcel(1)], settings.vehicles)).toBe(small);
      const half = Math.ceil(smallLimits.maxWeightGrams / 2) + 1;
      const heavy = [parcel(1, { weightGrams: half }), parcel(2, { weightGrams: half })];
      expect(smallestVehicleFor(heavy, settings.vehicles)).not.toBe(small);
      const frozen = parcel(1, { temperature: 'frozen' });
      const type = smallestVehicleFor([frozen], settings.vehicles);
      expect(type === undefined || settings.vehicles[type]!.temperatures.includes('frozen')).toBe(
        true,
      );
    });

    it("fills routes up to the Market's stops per route", () => {
      const many = Array.from({ length: settings.maxStopsPerRoute + 3 }, (_, i) =>
        parcel(i + 1, { dropoff: geoPoint(-27.47, 153.02 + (i % 3) * 0.0005) }),
      );
      const plan = autoPlan(many, first, settings);
      expect(plan.unplaced).toEqual([]);
      expect(plan.routes.flatMap((r) => r.parcels)).toHaveLength(many.length);
      for (const route of plan.routes) {
        expect(route.parcels.length).toBeLessThanOrEqual(settings.maxStopsPerRoute);
      }
      expect(plan.routes.length).toBeGreaterThanOrEqual(2);
    });

    it('leaves out a delivery no vehicle carries', () => {
      const plan = autoPlan([parcel(1, { weightGrams: 10_000_000 })], first, settings);
      expect(plan).toEqual({ routes: [], unplaced: [deliveryId(1)] });
    });
  });

  describe('a route', () => {
    it('grows into a larger vehicle without a courier, and refuses one that is full', () => {
      let route = planned([parcel(1)]);
      expect(route.vehicle).toBe(small);
      route = addStop(route, parcel(2, { minimumVehicle: big }), now, settings);
      expect(route.vehicle).toBe(big);
      expect(route.version).toBe(2);
      route = removeStop(route, deliveryId(2), now, settings);
      expect(route.stops).toHaveLength(1);
      const full = planned(
        Array.from({ length: settings.maxStopsPerRoute }, (_, i) => parcel(i + 1)),
        big,
      );
      expect(refusal(() => addStop(full, parcel(99), now, settings))).toBe('route.full');
    });

    it("keeps its courier's vehicle and refuses a parcel it cannot carry", () => {
      const route = assignRouteCourier(planned([parcel(1)]), courier, small, now, settings);
      expect(route.courierId).toBe(courier);
      const larger = parcel(2, { minimumVehicle: big });
      expect(refusal(() => addStop(route, larger, now, settings))).toBe('route.over-capacity');
    });

    it('refuses another area or window, and any change after the cut-off', () => {
      const route = planned([parcel(1)]);
      expect(
        refusal(() => addStop(route, parcel(2, { serviceAreaCode: 'area-2' }), now, settings)),
      ).toBe('route.wrong-area');
      const later = { start: windows[1]!.start, end: windows[1]!.end };
      expect(refusal(() => addStop(route, parcel(3, { window: later }), now, settings))).toBe(
        'route.wrong-window',
      );
      expect(refusal(() => addStop(route, parcel(4), first.cutOffAt, settings))).toBe(
        'route.past-cut-off',
      );
    });

    it('is released only with a courier and a delivery', () => {
      expect(refusal(() => releaseRoute(planned([parcel(1)]), now))).toBe('route.no-courier');
      const empty = assignRouteCourier(planned([], big), courier, big, now, settings);
      expect(refusal(() => releaseRoute(empty, now))).toBe('route.empty');
      const ready = assignRouteCourier(planned([parcel(1)]), courier, big, now, settings);
      expect(releaseRoute(ready, now)).toMatchObject({ status: 'RELEASED', releasedAt: now });
    });

    it('follows its deliveries to done and forgets the drop-offs', () => {
      const ready = assignRouteCourier(
        planned([parcel(1), parcel(2)]),
        courier,
        big,
        now,
        settings,
      );
      let route = releaseRoute(ready, now);
      const event = (status: string, previousStatus: string, who: string | null = courier) =>
        reportOf(route, { status, previousStatus, courierId: who });
      // Release opens the scheduled deliveries: not a drop.
      expect(event('dispatching', 'scheduled', null)).toEqual({ kind: 'none' });
      route = followStop(route, deliveryId(1), 3, event('picked-up', 'at-pickup'), now);
      expect(route.status).toBe('IN_PROGRESS');
      // A stale event changes nothing.
      expect(followStop(route, deliveryId(1), 2, { kind: 'dropped' }, now)).toBe(route);
      route = followStop(
        route,
        deliveryId(2),
        4,
        event('assigned', 'dispatching', 'someone-else'),
        now,
      );
      expect(route.stops.map((s) => s.deliveryId)).toEqual([deliveryId(1)]);
      route = followStop(route, deliveryId(1), 5, event('delivered', 'at-dropoff'), now);
      expect(route.status).toBe('DONE');
      expect(route.stops.every((s) => s.dropoff === null)).toBe(true);
    });

    it('drops a delivery that leaves a planned route', () => {
      const route = planned([parcel(1)]);
      expect(
        reportOf(route, { status: 'dispatching', previousStatus: 'scheduled', courierId: null }),
      ).toEqual({ kind: 'dropped' });
      expect(
        reportOf(route, { status: 'scheduled', previousStatus: 'scheduled', courierId: null }),
      ).toEqual({ kind: 'none' });
    });
  });

  describe('a scheduled job on a route', () => {
    const windowStart = first.start;
    const job = openDispatchJob(
      {
        id: uuidV7(1_820_000_000_000, new Uint8Array(10)) as Id<'DispatchJob'>,
        marketId,
        deliveryId: deliveryId(1),
        requirements: requirements(),
        stops: stops(),
        windowStart,
        windowEnd: first.end,
        deliveryVersion: 1,
      },
      now,
      { scheduledLeadMinutes: 45 },
    );

    it('keeps the window and the coarse drop-off while it waits', () => {
      expect(job.status).toBe('WAITING');
      expect(job.plan).toEqual({
        window: { start: windowStart, end: first.end },
        dropoff: stops().dropoff,
      });
    });

    it('is held back from offering while planned, and let go when the route lets go', () => {
      const held = holdForRoute(job, routeId);
      expect(held.nextActionAt).toBeUndefined();
      expect(sweep(held, windowStart, { maxRounds: 3 }).changed).toBe(false);
      const free = releaseHold(held, windowStart);
      expect(free.routeId).toBeUndefined();
      expect(free.nextActionAt?.equals(windowStart)).toBe(true);
      expect(sweep(free, windowStart, { maxRounds: 3 }).opened).toBe(true);
      expect(sweep(free, windowStart, { maxRounds: 3 }).job.plan).toBeUndefined();
    });

    it('forgets the plan once assigned', () => {
      const assigned = assignManually(holdForRoute(job, routeId), courier, big, now).job;
      expect(assigned.plan).toBeUndefined();
      expect(assigned.routeId).toBeUndefined();
      expect(refusal(() => holdForRoute(assigned, routeId))).toBe('route.not-plannable');
    });
  });
  describe('locks from auto-plan (package 81)', () => {
    const off = { ...settings, lockManualEdits: false };

    it('a planned route starts unlocked unless made locked, and is re-plannable while so', () => {
      const route = planned([parcel(1)]);
      expect(route.locked).toBe(false);
      expect(isReplannable(route)).toBe(true);
      const made = planRoute(
        {
          id: routeId,
          marketId,
          serviceAreaCode: 'area-1',
          date,
          window: first,
          vehicle: big,
          parcels: [],
          locked: true,
        },
        now,
        settings,
      );
      expect(made.locked).toBe(true);
      expect(isReplannable(made)).toBe(false);
    });

    it('a hand edit (add, remove, courier) locks the route when the Market says so', () => {
      expect(addStop(planned([parcel(1)]), parcel(2), now, settings).locked).toBe(true);
      expect(removeStop(planned([parcel(1)]), deliveryId(1), now, settings).locked).toBe(true);
      expect(assignRouteCourier(planned([parcel(1)]), courier, big, now, settings).locked).toBe(
        true,
      );
    });

    it('with lockManualEdits off a hand edit leaves the lock as it was, never unlocking', () => {
      expect(addStop(planned([parcel(1)]), parcel(2), now, off).locked).toBe(false);
      const locked = setRouteLock(planned([parcel(1)]), true, now);
      expect(removeStop(locked, deliveryId(1), now, off).locked).toBe(true);
      expect(editedByHand(locked, off)).toBe(locked);
    });

    it('locks and unlocks explicitly, a new version only on a change', () => {
      const route = planned([parcel(1)]);
      const locked = setRouteLock(route, true, now);
      expect(locked.locked).toBe(true);
      expect(locked.version).toBe(route.version + 1);
      expect(setRouteLock(locked, true, now)).toBe(locked);
      const unlocked = setRouteLock(locked, false, now);
      expect(unlocked.locked).toBe(false);
      expect(isReplannable(unlocked)).toBe(true);
    });

    it('refuses a lock change after the cut-off or once released', () => {
      const route = planned([parcel(1)]);
      expect(refusal(() => setRouteLock(route, true, first.cutOffAt))).toBe('route.past-cut-off');
      const released = releaseRoute(
        assignRouteCourier(route, courier, big, now, settings),
        first.cutOffAt,
      );
      expect(refusal(() => setRouteLock(released, false, now))).toBe('route.not-planned');
      expect(isReplannable({ ...released, locked: false })).toBe(false);
    });

    it("draws a route through its visits' points in order, without forgotten drop-offs", () => {
      const route = planned([parcel(1), parcel(2)]);
      const points = routePoints(route);
      expect(points).toHaveLength(4);
      expect(points[0]).toEqual(parcel(1).pickup);
      const done = {
        ...route,
        stops: route.stops.map((stop) => ({ ...stop, dropoff: null })),
      };
      expect(routePoints(done)).toHaveLength(2);
    });
  });
});

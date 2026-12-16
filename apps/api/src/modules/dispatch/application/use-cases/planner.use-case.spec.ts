import { geoPoint, parseId, Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import {
  FakeCourierAccounts,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  InMemoryRoutes,
  RecordingAudit,
  RecordingOutbox,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  courierId,
  plannerSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { VEHICLE_TYPES } from '../../domain/courier';
import { openDispatchJob, sweep } from '../../domain/dispatch-job';
import { windowsOn } from '../../domain/route-planning';
import type { PlannerDependencies } from '../route-planning';
import {
  AssignRouteCourier,
  AutoPlanWindow,
  CreateRoute,
  DeleteRoute,
  MoveStop,
  ReleaseRoute,
  SetRouteLock,
  ViewPlannerDay,
  ViewRouteLine,
} from './planner.use-case';
import { FollowRouteStop, SettleCutOffRoutes, ViewMyRoute } from './route-lifecycle.use-case';

const deliveryId = (n: number): Id<'Delivery'> =>
  `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Delivery'>;

let eventNumber = 0;
function delivered(): EventDelivery {
  eventNumber += 1;
  const id = parseId<'event'>(
    `0190b000-0000-7000-8000-${eventNumber.toString(16).padStart(12, '0')}`,
  );
  if (!id.ok) throw new Error('bad id');
  return { eventId: id.value, subscriber: 'dispatch.test', attempt: 1 };
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('planner use cases in %s (handoff 65)', (_code, marketId: MarketId) => {
  const settings = plannerSettings.get(marketId);
  const offered = VEHICLE_TYPES.filter((type) => settings.vehicles[type] !== undefined);
  const big = offered[offered.length - 1]!;
  const market = testMarketContext(marketId, 'mondapac');
  const system = testCallContext(market, 'system');
  const signedIn = (population: 'courier' | 'admin', accountId: string) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: accountId as never,
        sessionId: '0190c000-0000-7000-8000-000000000001' as never,
        merchantId: null,
      }),
      `planner-${population}-0001`,
    );
  const dispatcher = signedIn('admin', '0190c000-0000-7000-8000-0000000000ad');
  const routeCourier = courierId(7);
  const courierCall = signedIn('courier', routeCourier);

  const date = Temporal.PlainDate.from('2026-12-15');
  const day = date.toString();
  const windows = windowsOn(date, settings);
  const first = windows[0]!;
  const start = first.start.subtract({ hours: 20 });

  function setUp() {
    const clock = new FixedClock(start);
    const jobs = new InMemoryDispatchJobs();
    const routes = new InMemoryRoutes(jobs);
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const couriers = new FakeCourierAccounts();
    couriers.active.add(routeCourier);
    const deps: PlannerDependencies = {
      routes,
      jobs,
      reads: routes,
      settings: plannerSettings,
      couriers,
      outbox,
      audit,
      unitOfWork: new FakeUnitOfWork(outbox, audit),
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    const gate = openGate();
    /** A scheduled delivery of window `index`, its drop-off `n` hundred metres east. */
    const book = async (n: number, index = 0, area = 'area-1') => {
      const window = windows[index]!;
      const job = openDispatchJob(
        {
          id: `0190d000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'DispatchJob'>,
          marketId,
          deliveryId: deliveryId(n),
          requirements: requirements({
            serviceAreaCode: area,
            minimumVehicle: offered[0]!,
            temperature: 'ambient',
            weightGrams: 1000,
            volumeLitres: 5,
          }),
          stops: stops({ dropoff: geoPoint(-27.47, 153.02 + n * 0.001) }),
          windowStart: window.start,
          windowEnd: window.end,
          deliveryVersion: 1,
        },
        clock.now(),
        { scheduledLeadMinutes: 45 },
      );
      await jobs.insert(market, job);
    };
    return {
      clock,
      jobs,
      routes,
      outbox,
      audit,
      couriers,
      book,
      view: new ViewPlannerDay(gate, deps),
      autoPlan: new AutoPlanWindow(gate, deps),
      create: new CreateRoute(gate, deps),
      move: new MoveStop(gate, deps),
      assign: new AssignRouteCourier(gate, deps),
      release: new ReleaseRoute(gate, deps),
      remove: new DeleteRoute(gate, deps),
      lock: new SetRouteLock(gate, deps),
      deps,
      follow: new FollowRouteStop(gate, deps),
      settle: new SettleCutOffRoutes(gate, deps),
      mine: new ViewMyRoute(gate, deps),
    };
  }

  const value = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T => {
    if (!result.ok) throw new Error(`refused: ${result.error.code}`);
    return result.value;
  };

  it("shows a day's windows with their unplanned deliveries", async () => {
    const t = setUp();
    await t.book(1, 0);
    await t.book(2, 1);
    const shown = value(await t.view.execute(dispatcher, { date: day }));
    expect(shown.timeZone).toBe(settings.timeZone);
    expect(shown.windows).toHaveLength(settings.windows.length);
    expect(shown.windows[0]!.unplanned.map((p) => p.deliveryId)).toEqual([deliveryId(1)]);
    expect(shown.windows[1]!.unplanned.map((p) => p.deliveryId)).toEqual([deliveryId(2)]);
    expect(shown.windows[0]!.pastCutOff).toBe(false);
  });

  it('auto-plans a window into routes and holds its deliveries back from offering', async () => {
    const t = setUp();
    const count = settings.maxStopsPerRoute + 1;
    for (let n = 1; n <= count; n += 1) await t.book(n);
    await t.book(100, 0, 'area-2');
    const plan = value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' }),
    );
    expect(plan.routes.length).toBeGreaterThanOrEqual(2);
    expect(plan.routes.flatMap((r) => r.route.stops)).toHaveLength(count);
    for (let n = 1; n <= count; n += 1) {
      const job = (await t.jobs.findByDelivery(market, deliveryId(n)))!;
      expect(job.routeId).toBeDefined();
      expect(sweep(job, first.start, { maxRounds: 3 }).changed).toBe(false);
    }
    // The other area is untouched.
    expect((await t.jobs.findByDelivery(market, deliveryId(100)))!.routeId).toBeUndefined();
    const shown = value(await t.view.execute(dispatcher, { date: day, serviceArea: 'area-1' }));
    expect(shown.windows[0]!.unplanned).toEqual([]);
    expect(shown.windows[0]!.routes).toHaveLength(plan.routes.length);
  });

  it('moves a delivery between routes and back to unplanned', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2);
    const a = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle: big,
      }),
    );
    const b = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle: big,
      }),
    );
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: a.route.id }));
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(2), routeId: a.route.id }));
    const moved = value(
      await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: b.route.id }),
    );
    expect(moved.from?.route.stops.map((s) => s.deliveryId)).toEqual([deliveryId(2)]);
    expect(moved.to?.route.stops.map((s) => s.deliveryId)).toEqual([deliveryId(1)]);
    expect((await t.jobs.findByDelivery(market, deliveryId(1)))!.routeId).toBe(b.route.id);
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: null }));
    const job = (await t.jobs.findByDelivery(market, deliveryId(1)))!;
    expect(job.routeId).toBeUndefined();
    expect(job.nextActionAt?.equals(job.opensAt)).toBe(true);
  });

  it('refuses planning after the cut-off', async () => {
    const t = setUp();
    await t.book(1);
    t.clock.advance(
      Temporal.Duration.from({
        seconds: (first.cutOffAt.epochMilliseconds - start.epochMilliseconds) / 1000,
      }),
    );
    const result = await t.autoPlan.execute(dispatcher, {
      date: day,
      windowIndex: 0,
      serviceArea: 'area-1',
    });
    expect(!result.ok && result.error.code).toBe('route.past-cut-off');
  });

  it('releases a route: each delivery is assigned to its courier, audited once', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2);
    const plan = value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' }),
    );
    const route = plan.routes[0]!;
    const refused = await t.release.execute(dispatcher, { routeId: route.route.id });
    expect(!refused.ok && refused.error.code).toBe('route.no-courier');
    const inactive = await t.assign.execute(dispatcher, {
      routeId: route.route.id,
      courierId: courierId(9),
      vehicle: big,
    });
    expect(!inactive.ok && inactive.error.code).toBe('dispatch.courier-not-active');
    value(
      await t.assign.execute(dispatcher, {
        routeId: route.route.id,
        courierId: routeCourier,
        vehicle: big,
      }),
    );
    t.outbox.take();
    const released = value(await t.release.execute(dispatcher, { routeId: route.route.id }));
    expect(released.route.status).toBe('RELEASED');
    for (const n of [1, 2]) {
      const job = (await t.jobs.findByDelivery(market, deliveryId(n)))!;
      expect(job.status).toBe('ASSIGNED');
      expect(job.assignment?.courierId).toBe(routeCourier);
    }
    expect(t.outbox.types().filter((type) => type === 'dispatch.courier-assigned.v2')).toHaveLength(
      2,
    );
    // One push-worthy event for the courier: the route, with ids and a count only.
    expect(t.outbox.types().filter((type) => type === 'dispatch.route-released.v1')).toHaveLength(
      1,
    );
    // Naming the courier by hand locked the route (the Market's lockManualEdits is on).
    expect(t.audit.actions()).toEqual([
      'dispatch.route.courier-assigned',
      'dispatch.route.lock-changed',
      'dispatch.route.released',
    ]);

    const mine = value(await t.mine.execute(courierCall, {}));
    expect(mine?.id).toBe(route.route.id);
    expect(mine?.visits).toHaveLength(4);
    expect(mine?.visits.every((v) => !v.done)).toBe(true);

    // The courier picks up the first parcel, then delivers both.
    const follow = (n: number, version: number, status: string, previousStatus: string) =>
      t.follow.execute(system, {
        delivery: delivered(),
        deliveryId: deliveryId(n),
        deliveryVersion: version,
        status,
        previousStatus,
        courierId: routeCourier,
      });
    value(await follow(1, 5, 'picked-up', 'at-pickup'));
    expect((await t.routes.findById(market, route.route.id))!.status).toBe('IN_PROGRESS');
    value(await follow(1, 7, 'delivered', 'at-dropoff'));
    value(await follow(2, 7, 'delivered', 'at-dropoff'));
    expect((await t.routes.findById(market, route.route.id))!.status).toBe('DONE');
    expect(value(await t.mine.execute(courierCall, {}))).toBeNull();
  });

  it('deletes a planned route and lets its deliveries go', async () => {
    const t = setUp();
    await t.book(1);
    const plan = value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' }),
    );
    value(await t.remove.execute(dispatcher, { routeId: plan.routes[0]!.route.id }));
    expect(t.routes.routes.size).toBe(0);
    expect((await t.jobs.findByDelivery(market, deliveryId(1)))!.routeId).toBeUndefined();
    expect(t.audit.actions()).toEqual(['dispatch.route.dissolved']);
  });

  it('settles routes at the cut-off: released with a courier, dissolved without', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2, 0, 'area-2');
    const withCourier = value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' }),
    ).routes[0]!;
    value(
      await t.assign.execute(dispatcher, {
        routeId: withCourier.route.id,
        courierId: routeCourier,
        vehicle: big,
      }),
    );
    value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-2' }),
    );
    t.clock.advance(
      Temporal.Duration.from({
        seconds: (first.cutOffAt.epochMilliseconds - start.epochMilliseconds) / 1000,
      }),
    );
    const settled = value(await t.settle.execute(system, {}));
    expect(settled).toEqual({ released: 1, dissolved: 1 });
    expect((await t.jobs.findByDelivery(market, deliveryId(1)))!.status).toBe('ASSIGNED');
    const freed = (await t.jobs.findByDelivery(market, deliveryId(2)))!;
    expect(freed.routeId).toBeUndefined();
    expect(freed.nextActionAt).toBeDefined();
  });

  it('never hands a route to a courier disabled after being named', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2, 0, 'area-2');
    const named = async (area: string) => {
      const route = value(
        await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: area }),
      ).routes[0]!;
      value(
        await t.assign.execute(dispatcher, {
          routeId: route.route.id,
          courierId: routeCourier,
          vehicle: big,
        }),
      );
      return route.route.id;
    };
    const manual = await named('area-1');
    const atCutOff = await named('area-2');
    t.couriers.active.delete(routeCourier);
    const refused = await t.release.execute(dispatcher, { routeId: manual });
    expect(!refused.ok && refused.error.code).toBe('dispatch.courier-not-active');
    expect((await t.jobs.findByDelivery(market, deliveryId(1)))!.status).toBe('WAITING');
    t.clock.advance(
      Temporal.Duration.from({
        seconds: (first.cutOffAt.epochMilliseconds - start.epochMilliseconds) / 1000,
      }),
    );
    const settled = value(await t.settle.execute(system, {}));
    expect(settled).toEqual({ released: 0, dissolved: 2 });
    expect(await t.routes.findById(market, atCutOff)).toBeUndefined();
    for (const n of [1, 2]) {
      const job = (await t.jobs.findByDelivery(market, deliveryId(n)))!;
      expect(job.assignment).toBeUndefined();
      expect(job.routeId).toBeUndefined();
    }
  });

  it('drops a delivery that left a planned route', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2);
    const route = value(
      await t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' }),
    ).routes[0]!;
    value(
      await t.follow.execute(system, {
        delivery: delivered(),
        deliveryId: deliveryId(1),
        deliveryVersion: 2,
        status: 'cancelled',
        previousStatus: 'cancelled',
        courierId: null,
      }),
    );
    expect(
      (await t.routes.findById(market, route.route.id))!.stops.map((s) => s.deliveryId),
    ).toEqual([deliveryId(2)]);
  });

  it('refuses couriers and the system on the planner, and admins on the courier route', async () => {
    const t = setUp();
    for (const caller of [courierCall, system]) {
      const result = await t.view.execute(caller, { date: day });
      expect(!result.ok && result.error.code).toBe('access.denied');
    }
    const mine = await t.mine.execute(dispatcher, {});
    expect(!mine.ok && mine.error.code).toBe('access.denied');
    const unknown = await t.view.execute(dispatcher, { date: day, serviceArea: 'nowhere' });
    expect(!unknown.ok && unknown.error.code).toBe('route.invalid');
    const bad = await t.view.execute(dispatcher, { date: '2026-02-30' });
    expect(!bad.ok && bad.error.code).toBe('route.invalid');
  });
});

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('planner route locks in %s (package 81)', (_code, marketId: MarketId) => {
  const settings = plannerSettings.get(marketId);
  const offered = VEHICLE_TYPES.filter((type) => settings.vehicles[type] !== undefined);
  const big = offered[offered.length - 1]!;
  const market = testMarketContext(marketId, 'mondapac');
  const dispatcher = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '0190c000-0000-7000-8000-0000000000ad' as never,
      sessionId: '0190c000-0000-7000-8000-000000000001' as never,
      merchantId: null,
    }),
    'planner-lock-0001',
  );
  const date = Temporal.PlainDate.from('2026-12-15');
  const day = date.toString();
  const window = windowsOn(date, settings)[0]!;
  const start = window.start.subtract({ hours: 20 });

  function setUp(lockManualEdits = settings.lockManualEdits) {
    const clock = new FixedClock(start);
    const jobs = new InMemoryDispatchJobs();
    const routes = new InMemoryRoutes(jobs);
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const deps: PlannerDependencies = {
      routes,
      jobs,
      reads: routes,
      settings: {
        get: (id) => ({ ...plannerSettings.get(id), lockManualEdits }),
        serviceAreas: (id) => plannerSettings.serviceAreas(id),
      },
      couriers: new FakeCourierAccounts(),
      outbox,
      audit,
      unitOfWork: new FakeUnitOfWork(outbox, audit),
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    const gate = openGate();
    const book = async (n: number) => {
      const job = openDispatchJob(
        {
          id: `0190e000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'DispatchJob'>,
          marketId,
          deliveryId: deliveryId(n),
          requirements: requirements({
            serviceAreaCode: 'area-1',
            minimumVehicle: offered[0]!,
            temperature: 'ambient',
            weightGrams: 1000,
            volumeLitres: 5,
          }),
          stops: stops({ dropoff: geoPoint(-27.47, 153.02 + n * 0.001) }),
          windowStart: window.start,
          windowEnd: window.end,
          deliveryVersion: 1,
        },
        clock.now(),
        { scheduledLeadMinutes: 45 },
      );
      await jobs.insert(market, job);
    };
    return {
      clock,
      routes,
      jobs,
      audit,
      book,
      autoPlan: new AutoPlanWindow(gate, deps),
      create: new CreateRoute(gate, deps),
      move: new MoveStop(gate, deps),
      lock: new SetRouteLock(gate, deps),
      line: new ViewRouteLine(gate, {
        routes,
        unitOfWork: deps.unitOfWork,
        lines: {
          lineThrough: (_market, points, vehicle) =>
            Promise.resolve({ source: vehicle === 'bicycle' ? 'straight' : 'road', points }),
        },
      }),
    };
  }

  const value = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T => {
    if (!result.ok) throw new Error(`refused: ${result.error.code}`);
    return result.value;
  };
  const plan = (t: ReturnType<typeof setUp>) =>
    t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' });
  const onRoute = async (t: ReturnType<typeof setUp>, n: number) =>
    (await t.routes.findByDelivery(market, deliveryId(n)))?.id;

  it('the Market file locks manual edits by default', () => {
    expect(settings.lockManualEdits).toBe(true);
  });

  it('auto-plan again re-plans unlocked routes with the new deliveries', async () => {
    const t = setUp();
    await t.book(1);
    const first = value(await plan(t));
    expect(first.routes[0]!.route.locked).toBe(false);
    await t.book(2);
    const again = value(await plan(t));
    expect(again.kept).toBe(0);
    // The first route was dissolved and both deliveries planned again together.
    expect(await t.routes.findById(market, first.routes[0]!.route.id)).toBeUndefined();
    expect(again.routes.flatMap((r) => r.route.stops)).toHaveLength(2);
    expect(t.audit.actions()).toContain('dispatch.route.dissolved');
  });

  it('a route edited by hand is locked, and auto-plan leaves it and its deliveries alone', async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2);
    const made = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle: big,
      }),
    );
    expect(made.route.locked).toBe(true);
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: made.route.id }));
    const before = (await t.routes.findById(market, made.route.id))!;
    await t.book(3);
    const again = value(await plan(t));
    expect(again.kept).toBe(1);
    expect(await t.routes.findById(market, made.route.id)).toEqual(before);
    expect(await onRoute(t, 1)).toBe(made.route.id);
    // Only the remaining deliveries were planned.
    expect(again.routes.flatMap((r) => r.route.stops.map((s) => s.deliveryId)).sort()).toEqual(
      [deliveryId(2), deliveryId(3)].sort(),
    );
  });

  it('moving a delivery between auto-planned routes locks both, audited as a manual edit', async () => {
    const t = setUp();
    await t.book(1);
    const auto = value(await plan(t)).routes[0]!.route;
    const other = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle: big,
      }),
    ).route;
    const moved = value(
      await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: other.id }),
    );
    expect(moved.from?.route.locked).toBe(true);
    expect(moved.to?.route.locked).toBe(true);
    expect(t.audit.actions().filter((a) => a === 'dispatch.route.lock-changed')).toHaveLength(1);
    expect((await t.routes.findById(market, auto.id))!.locked).toBe(true);
  });

  it('with lockManualEdits off, a hand edit does not lock and auto-plan re-plans it', async () => {
    const t = setUp(false);
    await t.book(1);
    const made = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle: big,
      }),
    ).route;
    expect(made.locked).toBe(false);
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: made.id }));
    expect((await t.routes.findById(market, made.id))!.locked).toBe(false);
    value(await plan(t));
    expect(await t.routes.findById(market, made.id)).toBeUndefined();
    expect(await onRoute(t, 1)).toBeDefined();
  });

  it('a dispatcher locks and unlocks a route explicitly, audited; unlocked it is re-planned', async () => {
    const t = setUp(false);
    await t.book(1);
    const auto = value(await plan(t)).routes[0]!.route;
    const locked = value(await t.lock.execute(dispatcher, { routeId: auto.id, locked: true }));
    expect(locked.route.locked).toBe(true);
    // The same state again changes nothing and is not audited.
    value(await t.lock.execute(dispatcher, { routeId: auto.id, locked: true }));
    expect(t.audit.actions().filter((a) => a === 'dispatch.route.lock-changed')).toHaveLength(1);
    expect(value(await plan(t)).kept).toBe(1);
    expect(await t.routes.findById(market, auto.id)).toBeDefined();

    value(await t.lock.execute(dispatcher, { routeId: auto.id, locked: false }));
    expect(t.audit.actions().filter((a) => a === 'dispatch.route.lock-changed')).toHaveLength(2);
    expect(value(await plan(t)).kept).toBe(0);
    expect(await t.routes.findById(market, auto.id)).toBeUndefined();
    expect(await onRoute(t, 1)).toBeDefined();
  });

  it('refuses a lock after the cut-off, and for an unknown route', async () => {
    const t = setUp();
    await t.book(1);
    const auto = value(await plan(t)).routes[0]!.route;
    const unknown = await t.lock.execute(dispatcher, {
      routeId: '0190f000-0000-7000-8000-000000000001',
      locked: true,
    });
    expect(!unknown.ok && unknown.error.code).toBe('route.not-found');
    t.clock.advance(
      Temporal.Duration.from({
        seconds: (window.cutOffAt.epochMilliseconds - start.epochMilliseconds) / 1000,
      }),
    );
    const late = await t.lock.execute(dispatcher, { routeId: auto.id, locked: true });
    expect(!late.ok && late.error.code).toBe('route.past-cut-off');
  });

  it("answers a route's line through its stops in visiting order", async () => {
    const t = setUp();
    await t.book(1);
    await t.book(2);
    const auto = value(await plan(t)).routes[0]!.route;
    const line = value(await t.line.execute(dispatcher, { routeId: auto.id }));
    expect(line.points).toHaveLength(4);
    expect(line.source).toBe(auto.vehicle === 'bicycle' ? 'straight' : 'road');
    const missing = await t.line.execute(dispatcher, { routeId: 'nope' });
    expect(!missing.ok && missing.error.code).toBe('route.not-found');
  });
});

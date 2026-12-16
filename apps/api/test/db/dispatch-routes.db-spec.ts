import { geoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import {
  holdForRoute,
  openDispatchJob,
  type DispatchJob,
} from '../../src/modules/dispatch/domain/dispatch-job';
import {
  assignRouteCourier,
  followStop,
  planRoute,
  releaseRoute,
  removeStop,
  setRouteLock,
} from '../../src/modules/dispatch/domain/route';
import { windowsOn, type PlanParcel } from '../../src/modules/dispatch/domain/route-planning';
import { PrismaDispatchJobRepository } from '../../src/modules/dispatch/infrastructure/prisma-dispatch-job.repository';
import {
  PrismaPlannerReads,
  PrismaRouteRepository,
} from '../../src/modules/dispatch/infrastructure/prisma-route.repository';
import { VEHICLE_TYPES } from '../../src/modules/dispatch/domain/courier';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import { courierId, plannerSettings, requirements, stops } from '../support/dispatch-markets';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// Routes on PostgreSQL (handoff 65), for both Market fixtures as the application role: a planned
// route round-trips with its stops and visit order, its waiting jobs keep the planner's facts and
// the route that holds them, the planner's read finds only unplanned jobs of the day, an update
// replaces the stops under the version check, a done route forgets its drop-offs, a planned one
// is deleted, and no Market sees another's routes.

const newId = <K extends string>() => ids.next<K>();

describe('dispatch routes (database integration)', () => {
  let db: Persistence;
  let routes: PrismaRouteRepository;
  let reads: PrismaPlannerReads;
  let jobs: PrismaDispatchJobRepository;

  beforeAll(() => {
    db = createPersistence();
    routes = new PrismaRouteRepository(db.service);
    reads = new PrismaPlannerReads(db.service);
    jobs = new PrismaDispatchJobRepository(db.service);
  });

  afterAll(async () => {
    await db.close();
  });

  const inUnit = <T>(code: string, work: () => Promise<T>, readOnly = false) =>
    db.unitOfWork.run(
      marketOf(code),
      async () => ({ ok: true as const, value: await work() }),
      readOnly ? { readOnly: true } : {},
    );

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const settings = plannerSettings.get(market.marketId);
    const small = VEHICLE_TYPES.find((type) => settings.vehicles[type] !== undefined)!;
    // A day of its own per Market and run, far ahead, so earlier runs never show up.
    const date = Temporal.PlainDate.from('2027-01-04').add({ days: code === 'AU' ? 0 : 1 });
    const first = windowsOn(date, settings)[0]!;
    const now = first.start.subtract({ hours: 20 });

    async function waitingJob(n: number): Promise<DispatchJob> {
      const job = openDispatchJob(
        {
          id: newId<'DispatchJob'>(),
          marketId: market.marketId,
          deliveryId: newId<'Delivery'>(),
          requirements: requirements({
            minimumVehicle: small,
            temperature: 'ambient',
            weightGrams: 1000,
            volumeLitres: 5,
          }),
          stops: stops({ dropoff: geoPoint(-27.47, 153.02 + n * 0.001) }),
          windowStart: first.start,
          windowEnd: first.end,
          deliveryVersion: 1,
        },
        now,
        { scheduledLeadMinutes: 45 },
      );
      await inUnit(code, () => jobs.insert(market, job));
      return job;
    }

    const parcelOf = (job: DispatchJob): PlanParcel => ({
      deliveryId: job.deliveryId,
      serviceAreaCode: job.requirements.serviceAreaCode,
      pickup: job.requirements.pickup,
      dropoff: job.plan!.dropoff,
      minimumVehicle: job.requirements.minimumVehicle,
      weightGrams: job.requirements.weightGrams,
      volumeLitres: job.requirements.volumeLitres,
      temperature: job.requirements.temperature,
      window: job.plan!.window,
    });

    it('stores a planned route with its stops, holds its jobs and reads the unplanned ones', async () => {
      const [a, b, c] = [await waitingJob(1), await waitingJob(2), await waitingJob(3)];
      const day = { from: first.start, to: first.end };
      const before = await inUnit(code, () => reads.unplanned(market, day, undefined, 50), true);
      expect(before.ok && before.value.map((p) => p.deliveryId)).toEqual(
        expect.arrayContaining([a.deliveryId, b.deliveryId, c.deliveryId]),
      );
      const before0 = before.ok ? before.value.find((p) => p.deliveryId === a.deliveryId) : null;
      expect(before0).toEqual(parcelOf(a));

      const route = planRoute(
        {
          id: newId<'DispatchRoute'>(),
          marketId: market.marketId,
          serviceAreaCode: 'area-1',
          date,
          window: first,
          parcels: [parcelOf(a), parcelOf(b)],
        },
        now,
        settings,
      );
      await inUnit(code, async () => {
        await routes.insert(market, route);
        await jobs.update(market, holdForRoute(a, route.id));
        await jobs.update(market, holdForRoute(b, route.id));
      });

      const read = await inUnit(code, () => routes.findById(market, route.id), true);
      expect(read.ok && read.value).toEqual(route);
      const byDelivery = await inUnit(
        code,
        () => routes.findByDelivery(market, b.deliveryId),
        true,
      );
      expect(byDelivery.ok && byDelivery.value?.id).toBe(route.id);
      const onDate = await inUnit(code, () => routes.findOnDate(market, date, 'area-1'), true);
      expect(onDate.ok && onDate.value.map((r) => r.id)).toContain(route.id);
      const held = await inUnit(code, () => jobs.findByDelivery(market, a.deliveryId), true);
      expect(held.ok && held.value?.routeId).toBe(route.id);
      expect(held.ok && held.value?.nextActionAt).toBeUndefined();

      const after = await inUnit(code, () => reads.unplanned(market, day, 'area-1', 50), true);
      const left = after.ok ? after.value.map((p) => p.deliveryId) : [];
      expect(left).toContain(c.deliveryId);
      expect(left).not.toContain(a.deliveryId);

      // Another Market sees none of it.
      const other = marketOf(otherMarketOf(code));
      const elsewhere = await inUnit(
        otherMarketOf(code),
        () => routes.findById(other, route.id),
        true,
      );
      expect(elsewhere.ok && elsewhere.value).toBeUndefined();
    });

    it('replaces stops under the version check, finishes a route and deletes a planned one', async () => {
      const [a, b] = [await waitingJob(4), await waitingJob(5)];
      const planned = planRoute(
        {
          id: newId<'DispatchRoute'>(),
          marketId: market.marketId,
          serviceAreaCode: 'area-1',
          date,
          window: first,
          parcels: [parcelOf(a), parcelOf(b)],
        },
        now,
        settings,
      );
      await inUnit(code, () => routes.insert(market, planned));
      expect(planned.locked).toBe(false);
      const smaller = removeStop(planned, b.deliveryId, now, settings);
      await inUnit(code, () => routes.update(market, smaller));
      // A hand edit locks the route (package 81): the lock is stored and read back.
      const locked = await inUnit(code, () => routes.findById(market, planned.id), true);
      expect(locked.ok && locked.value?.locked).toBe(settings.lockManualEdits);
      const stale = await inUnit(code, () => routes.update(market, smaller)).catch(
        (e: unknown) => e,
      );
      expect(stale).toBeInstanceOf(StaleAggregateError);

      const courier = courierId(3);
      const released = releaseRoute(
        assignRouteCourier(smaller, courier, small, now, settings),
        now,
      );
      await inUnit(code, () =>
        routes.update(market, { ...released, version: smaller.version + 1 }),
      );
      const active = await inUnit(code, () => routes.findActiveFor(market, courier), true);
      expect(active.ok && active.value.map((r) => r.id)).toContain(planned.id);

      const stored = { ...released, version: smaller.version + 1 };
      const done = followStop(stored, a.deliveryId, 9, { kind: 'finished' }, now);
      await inUnit(code, () => routes.update(market, done));
      const read = await inUnit(code, () => routes.findById(market, planned.id), true);
      expect(read.ok && read.value?.status).toBe('DONE');
      expect(read.ok && read.value?.stops[0]!.dropoff).toBeNull();

      const empty = planRoute(
        {
          id: newId<'DispatchRoute'>(),
          marketId: market.marketId,
          serviceAreaCode: 'area-1',
          date,
          window: first,
          vehicle: small,
          parcels: [parcelOf(b)],
        },
        now,
        settings,
      );
      await inUnit(code, () => routes.insert(market, empty));
      // An explicit lock is stored and read back.
      const lockedEmpty = setRouteLock(empty, true, now);
      await inUnit(code, () => routes.update(market, lockedEmpty));
      const lockRead = await inUnit(code, () => routes.findById(market, empty.id), true);
      expect(lockRead.ok && lockRead.value?.locked).toBe(true);
      await inUnit(code, () => routes.delete(market, lockedEmpty));
      const gone = await inUnit(code, () => routes.findById(market, empty.id), true);
      expect(gone.ok && gone.value).toBeUndefined();
      const due = await inUnit(
        code,
        () => routes.findPlannedPastCutOff(market, first.cutOffAt, 50),
        true,
      );
      expect(due.ok && due.value).not.toContain(planned.id);
    });
  });
});

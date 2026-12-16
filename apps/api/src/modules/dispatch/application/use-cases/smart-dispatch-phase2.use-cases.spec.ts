import {
  geoPoint,
  parseId,
  Temporal,
  type GeoPoint,
  type Id,
  type MarketId,
} from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { InMemoryCouriers } from '../../../../../test/support/dispatch-couriers';
import {
  FakeCourierAccounts,
  FakeCourierEmployment,
  FakeDeliveryFacts,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  makeAdvancer,
  RecordingAudit,
  RecordingOutbox,
  smartFakes,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  courier,
  courierId,
  dispatchSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  openDispatchJob,
  pendingOffers,
  recordAssignment,
  recordCollection,
} from '../../domain/dispatch-job';
import type { DispatchSettings } from '../../domain/dispatch-settings';
import type { SmartSettings } from '../../domain/smart-dispatch';
import { AdvanceDispatchJobs } from './advance-dispatch-jobs.use-case';
import { OpenDispatchJob } from './open-dispatch-job.use-case';
import { ConfirmSuggestion } from './smart-dispatch.use-case';

const start = Temporal.Instant.from('2026-11-02T08:00:00Z');
const P1 = geoPoint(-27.47, 153.02);
const north = (point: GeoPoint, metres: number) =>
  geoPoint(point.lat + metres / 111_000, point.lng);
const delivery = (n: number) =>
  `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Delivery'>;

let eventCounter = 0;
function delivered(): EventDelivery {
  eventCounter += 1;
  const id = parseId<'event'>(
    `0190b000-0000-7000-8000-${eventCounter.toString(16).padStart(12, '0')}`,
  );
  if (!id.ok) throw new Error('bad id');
  return { eventId: id.value, subscriber: 'dispatch.test', attempt: 1 };
}

/** Every smart feature off and the ETA a straight line, for a test to switch features on. */
function quiet(base: SmartSettings): SmartSettings {
  return {
    ...base,
    scoring: 'off',
    employeeDirect: 'off',
    eta: { ...base.eta, source: 'straight' },
    escalation: {
      radius: { ...base.escalation.radius, enabled: false },
      wave: { ...base.escalation.wave, enabled: false },
    },
    payBoost: { ...base.payBoost, enabled: false },
    areaModes: {},
    windows: [],
    // No idle or fairness pull: the cost is the ETA alone.
    idleMinutesPerHour: 0,
    fairnessMinutesPerDelivery: 0,
    reliabilityMaxMinutes: 0,
    batch: { ...base.batch, state: 'off', intervalSeconds: 15 },
    soonFree: { ...base.soonFree, state: 'off', withinMinutes: 8 },
    stacking: {
      ...base.stacking,
      state: 'off',
      maxOrders: 2,
      pickupRadiusMetres: 300,
      detourMaxMinutes: 10,
      pickupExtraMinutes: 3,
    },
  };
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('smart dispatch phase 2 in %s (handoff 82)', (_code, marketId: MarketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const system = testCallContext(market, 'system');
  const dispatcher = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '0190c000-0000-7000-8000-0000000000ad' as never,
      sessionId: '0190c000-0000-7000-8000-000000000001' as never,
      merchantId: null,
    }),
    'dispatch-admin-0001',
  );
  const base = dispatchSettings.get(marketId);

  function setUp(smart: Partial<SmartSettings>, tweak: Partial<DispatchSettings> = {}) {
    carried.clear();
    const current: DispatchSettings = {
      ...base,
      waveSize: 1,
      ...tweak,
      smart: { ...quiet(base.smart), ...smart },
    };
    const settings = { get: () => current };
    const gate = openGate();
    const clock = new FixedClock(start);
    const jobs = new InMemoryDispatchJobs();
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork(outbox, audit);
    const couriers = new InMemoryCouriers();
    const facts = new FakeDeliveryFacts();
    const ids = new SequenceIdGenerator(clock);
    const fakes = smartFakes();
    const advancer = makeAdvancer(
      jobs,
      settings,
      couriers,
      couriers,
      facts,
      outbox,
      unitOfWork,
      ids,
      clock,
      fakes,
    );
    const deps = {
      jobs,
      pauses: fakes.pauses,
      holds: fakes.holds,
      settings,
      couriers: new FakeCourierAccounts(),
      employment: new FakeCourierEmployment(),
      outbox,
      audit,
      unitOfWork,
      ids,
      clock,
    };
    return {
      clock,
      jobs,
      couriers,
      facts,
      fakes,
      deps,
      gate,
      open: new OpenDispatchJob(gate, { jobs, facts, settings, unitOfWork, ids, clock, advancer }),
      sweeper: new AdvanceDispatchJobs(gate, {
        jobs,
        unitOfWork,
        clock,
        advancer,
        settings,
        pauses: fakes.pauses,
        audit,
        metrics: fakes.metrics,
        batchRuns: new Map(),
      }),
    };
  }
  type Setup = ReturnType<typeof setUp>;

  /** The deliveries each courier carries, as fleet reports them (picked up or not). */
  const carried = new Map<number, Id<'Delivery'>[]>();
  /** Courier n at `point` (distance as tracking would report it from P1). */
  const put = (t: Setup, n: number, point: GeoPoint, busy = false) =>
    t.couriers.put(
      market,
      courier(n, busy ? { busy: true, carrying: carried.get(n) ?? [] } : {}),
      Math.round(Math.abs(point.lat - P1.lat) * 111_000),
      point,
    );
  const book = async (t: Setup, n: number, pickup: GeoPoint, overrides = {}) => {
    t.facts.book(delivery(n), { pickup: { postcode: '4000', point: pickup }, ...overrides });
    const opened = await t.open.execute(system, {
      delivery: delivered(),
      deliveryId: delivery(n),
      deliveryVersion: 1,
    });
    if (!opened.ok) throw new Error(opened.error.code);
  };
  const sweep = async (t: Setup) => {
    const swept = await t.sweeper.execute(system, {});
    if (!swept.ok) throw new Error(swept.error.code);
  };
  const jobOf = async (t: Setup, n: number) => (await t.jobs.findByDelivery(market, delivery(n)))!;
  const offeredTo = async (t: Setup, n: number) =>
    pendingOffers(await jobOf(t, n)).map((offer) => offer.courierId);
  /**
   * Courier `who` carries delivery `n`: in `status` in delivery, in fleet's open deliveries, and
   * in dispatch ASSIGNED before the pickup or COLLECTED after it, as in production.
   */
  const carrying = async (
    t: Setup,
    who: number,
    n: number,
    status: string,
    pickup: GeoPoint,
    dropoff: GeoPoint,
  ) => {
    t.facts.book(delivery(n), {
      status,
      pickup: { postcode: '4000', point: pickup },
      dropoff: { postcode: '4101', point: dropoff },
    });
    const job = openDispatchJob(
      {
        id: `0190a000-0000-7000-8009-${n.toString(16).padStart(12, '0')}` as Id<'DispatchJob'>,
        marketId,
        deliveryId: delivery(n),
        requirements: requirements({ pickup }),
        stops: stops(),
        deliveryVersion: 1,
      },
      start,
      base,
    );
    const assigned = recordAssignment(job, courierId(who), start).job;
    const pickedUp = ['PICKED_UP', 'AT_DROPOFF'].includes(status);
    await t.jobs.insert(
      market,
      pickedUp ? recordCollection(assigned, courierId(who), start).job : assigned,
    );
    carried.set(who, [...(carried.get(who) ?? []), delivery(n)]);
  };

  describe('batch matching', () => {
    // Pickups 2 km apart; courier 1 between them, courier 2 south of the first. One job after
    // the other takes courier 1 for job 1 (0.5 km) and leaves job 2 courier 2 (3 km); together
    // job 1 gets courier 2 (1 km) and job 2 courier 1 (1.5 km).
    const P2 = north(P1, 2000);
    const place = (t: Setup) => {
      put(t, 1, north(P1, 500));
      put(t, 2, north(P1, -1000));
    };

    it('on: waits for the batch, then gives the jobs couriers with the lowest total', async () => {
      const t = setUp({ batch: { ...base.smart.batch, state: 'on', intervalSeconds: 15 } });
      place(t);
      await book(t, 1, P1);
      await book(t, 2, P2);
      expect(await offeredTo(t, 1)).toEqual([]);
      expect(await offeredTo(t, 2)).toEqual([]);

      await sweep(t);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
      expect(await offeredTo(t, 2)).toEqual([courierId(1)]);
      expect(t.fakes.metrics.lines).toContain(`batch ${marketId} 2 2`);
    });

    it('on: a wave due between batches waits for the next one', async () => {
      const t = setUp({ batch: { ...base.smart.batch, state: 'on', intervalSeconds: 15 } });
      place(t);
      await sweep(t); // the batch runs (nothing due)
      await book(t, 1, P1);
      t.clock.set(start.add({ seconds: 5 }));
      await sweep(t);
      expect(await offeredTo(t, 1)).toEqual([]);

      t.clock.set(start.add({ seconds: 15 }));
      await sweep(t);
      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
    });

    it('shadow: offers one job after the other, and shows and counts the batch choice', async () => {
      const t = setUp({ batch: { ...base.smart.batch, state: 'shadow' } });
      place(t);
      // Opened in the same moment, before any sweep: the batch sees both due.
      t.facts.book(delivery(1), { pickup: { postcode: '4000', point: P1 } });
      t.facts.book(delivery(2), { pickup: { postcode: '4000', point: P2 } });
      for (const n of [1, 2]) {
        await t.jobs.insert(
          market,
          openDispatchJob(
            {
              id: `0190a000-0000-7000-8008-00000000000${n}` as Id<'DispatchJob'>,
              marketId,
              deliveryId: delivery(n),
              requirements: requirements({ pickup: n === 1 ? P1 : P2 }),
              stops: stops(),
              deliveryVersion: 1,
            },
            start,
            base,
          ),
        );
      }

      await sweep(t);

      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
      expect((await jobOf(t, 1)).suggestion).toMatchObject({
        kind: 'shadow',
        batchCourierId: courierId(2),
        actualCourierId: courierId(1),
      });
      expect(t.fakes.metrics.lines).toContain(`shadow ${marketId} batch false`);
    });

    it('off: nothing waits and nothing is recorded', async () => {
      const t = setUp({});
      place(t);
      await book(t, 1, P1);
      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
      expect((await jobOf(t, 1)).suggestion).toBeUndefined();
    });
  });

  describe('stacking', () => {
    const scoring = { scoring: 'on' as const };

    it('on: offers a second job from the same pickup to the courier who has not picked up', async () => {
      const t = setUp({ ...scoring, stacking: { ...quiet(base.smart).stacking, state: 'on' } });
      await carrying(t, 1, 50, 'ASSIGNED', P1, north(P1, 3000));
      put(t, 1, north(P1, 400), true);
      put(t, 2, north(P1, -3000));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
      expect(t.fakes.metrics.lines).toContain(`busy ${marketId} stacked`);
    });

    it('shadow: offers the free courier and shows the stack', async () => {
      const t = setUp({ ...scoring, stacking: { ...quiet(base.smart).stacking, state: 'shadow' } });
      await carrying(t, 1, 50, 'ASSIGNED', P1, north(P1, 3000));
      put(t, 1, north(P1, 400), true);
      put(t, 2, north(P1, -3000));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
      expect((await jobOf(t, 1)).suggestion).toMatchObject({
        kind: 'shadow',
        courierId: courierId(1),
        busy: { kind: 'stacked' },
      });
    });

    it('never stacks on a picked-up job, a scheduled job, or a courier on a route', async () => {
      const t = setUp({ ...scoring, stacking: { ...quiet(base.smart).stacking, state: 'on' } });
      await carrying(t, 1, 50, 'PICKED_UP', P1, north(P1, 30_000));
      await carrying(t, 3, 51, 'ASSIGNED', P1, north(P1, 3000));
      t.jobs.onRoute.add(courierId(3));
      put(t, 1, north(P1, 100), true);
      put(t, 3, north(P1, 100), true);
      put(t, 2, north(P1, -3000));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
    });

    it('counts parcels already picked up: never past the most orders (Hassan H1)', async () => {
      const t = setUp({ scoring: 'on', stacking: { ...quiet(base.smart).stacking, state: 'on' } });
      // Job 50 picked up (COLLECTED in dispatch), job 51 from the same pickup not yet.
      await carrying(t, 1, 50, 'PICKED_UP', P1, north(P1, 3000));
      await carrying(t, 1, 51, 'ASSIGNED', P1, north(P1, 3000));
      put(t, 1, north(P1, 50), true);
      put(t, 2, north(P1, -3000));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
    });

    it('drops the stack when the courier took another job meanwhile', async () => {
      const t = setUp({ ...scoring, stacking: { ...quiet(base.smart).stacking, state: 'on' } });
      await carrying(t, 1, 50, 'ASSIGNED', P1, north(P1, 3000));
      put(t, 1, north(P1, 400), true);
      put(t, 2, north(P1, -3000));
      let raced = false;
      t.jobs.onLock = () => {
        if (raced) return;
        raced = true;
        void carrying(t, 1, 52, 'ASSIGNED', P1, north(P1, 3000));
      };
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
    });
  });

  describe('couriers about to finish', () => {
    it('on: offers the courier finishing next door before a free courier far away', async () => {
      const t = setUp({ scoring: 'on', soonFree: { state: 'on', withinMinutes: 8 } });
      await carrying(t, 1, 60, 'PICKED_UP', north(P1, -9000), north(P1, 800));
      put(t, 1, north(P1, 1200), true);
      put(t, 2, north(P1, -4500));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
      expect(t.fakes.metrics.lines).toContain(`busy ${marketId} soon-free`);
    });

    it('shadow: offers the free courier and shows the soon-free choice', async () => {
      const t = setUp({ scoring: 'on', soonFree: { state: 'shadow', withinMinutes: 8 } });
      await carrying(t, 1, 60, 'PICKED_UP', north(P1, -9000), north(P1, 800));
      put(t, 1, north(P1, 1200), true);
      put(t, 2, north(P1, -4500));
      await book(t, 1, P1);

      expect(await offeredTo(t, 1)).toEqual([courierId(2)]);
      expect((await jobOf(t, 1)).suggestion).toMatchObject({ busy: { kind: 'soon-free' } });
    });

    it('lets a dispatcher confirm an assisted suggestion of a courier about to finish', async () => {
      const t = setUp({ soonFree: { state: 'on', withinMinutes: 8 } }, { mode: 'assisted' });
      await carrying(t, 1, 60, 'PICKED_UP', north(P1, -9000), north(P1, 800));
      put(t, 1, north(P1, 1200), true);
      await book(t, 1, P1);
      const job = await jobOf(t, 1);
      expect(job.suggestion).toMatchObject({ kind: 'assisted', busy: { kind: 'soon-free' } });

      t.deps.couriers.active.add(courierId(1));
      t.deps.employment.types.set(courierId(1), 'contractor');
      const confirmed = await new ConfirmSuggestion(t.gate, t.deps).execute(dispatcher, {
        deliveryId: delivery(1),
        courierId: courierId(1),
      });
      expect(confirmed.ok).toBe(true);
      expect(await offeredTo(t, 1)).toEqual([courierId(1)]);
    });
  });
});

import {
  geoPoint,
  Temporal,
  type CallContext,
  type GeoPoint,
  type Id,
  type MarketContext,
  type MarketId,
} from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import { InMemoryCouriers } from '../../../../../test/support/dispatch-couriers';
import {
  FakeCourierAccounts,
  FakeDeliveryFacts,
  FakeTravelTimes,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  InMemoryHolds,
  RecordingAudit,
  RecordingOutbox,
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
import { openDispatchJob, type DispatchJob } from '../../domain/dispatch-job';
import type { DispatchSettings } from '../../domain/dispatch-settings';
import type { EtaWatchSettings, WatchRecord } from '../../domain/eta-watch';
import type { DispatchSettingsProvider } from '../ports';
import { RescueDelivery } from './rescue-delivery.use-case';
import type { CourierLocator, EtaWatchRepository } from './rescue-ports';
import { ViewEtaWatch, ViewRescueOptions } from './rescue-view.use-case';
import { WatchDeliveryEtas } from './rescue-watch.use-case';

/** The watch's records in memory. */
class InMemoryEtaWatch implements EtaWatchRepository {
  readonly records = new Map<string, WatchRecord>();
  constructor(private readonly jobs: InMemoryDispatchJobs) {}

  find(_market: MarketContext, deliveryIds: readonly Id<'Delivery'>[]) {
    return Promise.resolve(
      new Map(
        deliveryIds.flatMap((id) => {
          const found = this.records.get(id);
          return found === undefined ? [] : [[id, found] as const];
        }),
      ),
    );
  }

  save(_market: MarketContext, records: readonly WatchRecord[]) {
    for (const record of records) this.records.set(record.deliveryId, record);
    return Promise.resolve();
  }

  alerts(_market: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.records.values()].filter((r) => !r.closed && r.state !== 'on-track').slice(0, limit),
    );
  }

  closeUnseen(_market: MarketContext, before: Temporal.Instant) {
    let count = 0;
    for (const [id, record] of this.records) {
      if (!record.closed && Temporal.Instant.compare(record.checkedAt, before) < 0) {
        this.records.set(id, { ...record, closed: true });
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  lastCheck() {
    const all = [...this.records.values()].map((r) => r.checkedAt);
    return Promise.resolve(all.sort((a, b) => Temporal.Instant.compare(a, b)).at(-1));
  }

  watchableJobs(market: MarketContext) {
    return Promise.resolve(
      [...this.jobs.jobs.values()]
        .filter(
          (job) =>
            job.marketId === market.marketId &&
            ['OFFERING', 'EXHAUSTED', 'ASSIGNED', 'COLLECTED'].includes(job.status) &&
            this.records.get(job.deliveryId)?.closed !== true,
        )
        .map((job) => job.id),
    );
  }
}

class FakeLocator implements CourierLocator {
  readonly points = new Map<string, GeoPoint>();
  positionOf(_context: CallContext, courierId: Id<'Courier'>) {
    return Promise.resolve(this.points.get(courierId));
  }
}

/** The Market's settings with the delay watch changed as a test needs. */
function withWatch(changes: Partial<EtaWatchSettings>): DispatchSettingsProvider {
  return {
    get(marketId: MarketId): DispatchSettings {
      const base = dispatchSettings.get(marketId);
      return { ...base, etaWatch: { ...base.etaWatch, ...changes } };
    },
  };
}

const deliveryId = '0190a000-0000-7000-8000-0000000000d6' as Id<'Delivery'>;
const pickup = geoPoint(-27.47, 153.02);
/** About 10 km from the pickup: a slow courier. */
const far = geoPoint(-27.56, 153.02);
/** About 50 m from the pickup. */
const near = geoPoint(-27.4705, 153.02);

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the delay watch and rescue in %s (handoff 96)', (_code, marketId: MarketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const system = testCallContext(market, 'system');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '0190c000-0000-7000-8000-0000000000ad' as never,
      sessionId: '0190c000-0000-7000-8000-000000000001' as never,
      merchantId: null,
    }),
    'rescue-admin-0001',
  );
  const base = dispatchSettings.get(marketId);
  // Booked so that 10 minutes are left before the delivery is due.
  const now = Temporal.Instant.from('2026-12-31T23:00:00Z');
  const bookedAt = now.subtract({ minutes: base.onDemandTargetMinutes - 10 });

  function setUp(changes: Partial<EtaWatchSettings> = {}, method: 'offer' | 'manual' = 'offer') {
    const gate = openGate();
    const clock = new FixedClock(now);
    const jobs = new InMemoryDispatchJobs();
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const unitOfWork = new FakeUnitOfWork(outbox, audit);
    const couriers = new InMemoryCouriers();
    const facts = new FakeDeliveryFacts();
    const travel = new FakeTravelTimes();
    const holds = new InMemoryHolds();
    const locator = new FakeLocator();
    const watch = new InMemoryEtaWatch(jobs);
    const accounts = new FakeCourierAccounts();
    const settings = withWatch({
      state: 'on',
      notify: { recipient: 'on', merchant: 'off', minDelayMinutes: 5 },
      ...changes,
    });
    const opened = openDispatchJob(
      {
        id: '0190a000-0000-7000-8000-0000000000e6' as Id<'DispatchJob'>,
        marketId,
        deliveryId,
        requirements: requirements({ pickup, temperature: 'chilled' }),
        stops: stops(),
        deliveryVersion: 1,
      },
      bookedAt,
      base,
    );
    const job: DispatchJob = {
      ...opened,
      status: 'ASSIGNED',
      assignment: { courierId: courierId(1), vehicle: 'car', method, at: bookedAt },
    };
    jobs.jobs.set(`${marketId}|${job.id}`, job);
    facts.book(deliveryId, { status: 'ASSIGNED', pickup: { postcode: '4000', point: pickup } });
    locator.points.set(courierId(1), far);
    couriers.put(market, courier(2, { employed: true }), 60, near);
    accounts.active.add(courierId(2));
    const candidates = {
      availability: couriers,
      proximity: couriers,
      travel,
      jobs,
      holds,
      unitOfWork,
      clock,
    };
    return {
      jobs,
      outbox,
      audit,
      facts,
      watch,
      clock,
      check: new WatchDeliveryEtas(gate, {
        ...candidates,
        watch,
        facts,
        locator,
        settings,
        outbox,
        audit,
      }),
      view: new ViewEtaWatch(gate, { watch, settings, unitOfWork }),
      options: new ViewRescueOptions(gate, { ...candidates, watch, settings }),
      rescue: new RescueDelivery(gate, {
        jobs,
        watch,
        couriers: accounts,
        outbox,
        audit,
        unitOfWork,
        clock,
      }),
    };
  }

  it('marks a delivery late, tells the recipient once, and records a shadow rescue', async () => {
    const t = setUp({ autoRescue: { ...base.etaWatch.autoRescue, state: 'shadow' } });
    const result = await t.check.execute(system, {});
    expect(result.ok && result.value).toMatchObject({
      ran: true,
      watched: 1,
      shadowRescues: 1,
      rescued: 0,
    });
    const record = t.watch.records.get(deliveryId);
    expect(record).toMatchObject({ state: 'late', phase: 'to-pickup', notifiedRecipient: true });
    expect(record?.shadowRescue?.courierId).toBe(courierId(2));
    expect(t.outbox.types()).toEqual(['dispatch.delivery-delayed.v1']);
    expect(t.outbox.events[0]?.payload).toMatchObject({
      notifyRecipient: true,
      notifyMerchant: false,
    });
    // Shadow acts on nobody.
    expect((await t.jobs.findByDelivery(market, deliveryId))?.assignment?.courierId).toBe(
      courierId(1),
    );

    // Within the interval nothing runs; after it, nobody is told twice.
    const again = await t.check.execute(system, {});
    expect(again.ok && again.value.ran).toBe(false);
    t.clock.advance(Temporal.Duration.from({ minutes: 10 }));
    const later = await t.check.execute(system, {});
    expect(later.ok && later.value.ran).toBe(true);
    expect(t.outbox.types()).toEqual(['dispatch.delivery-delayed.v1']);
  });

  it('moves the delivery to a nearer employee when automatic rescue is on, once', async () => {
    const t = setUp({
      autoRescue: { ...base.etaWatch.autoRescue, state: 'on', maxPerDelivery: 1 },
    });
    const result = await t.check.execute(system, {});
    expect(result.ok && result.value.rescued).toBe(1);
    const job = await t.jobs.findByDelivery(market, deliveryId);
    expect(job?.assignment?.courierId).toBe(courierId(2));
    expect(t.audit.actions()).toEqual(['dispatch.job.rescued']);
    expect(t.outbox.types()).toContain('dispatch.courier-assigned.v2');
    expect(t.watch.records.get(deliveryId)?.lastRescue).toMatchObject({
      courierId: courierId(2),
      method: 'automatic',
    });
  });

  it("never moves a dispatcher's assignment, nor anything when the watch is off", async () => {
    const manual = setUp({ autoRescue: { ...base.etaWatch.autoRescue, state: 'on' } }, 'manual');
    const checked = await manual.check.execute(system, {});
    expect(checked.ok && checked.value.rescued).toBe(0);
    expect((await manual.jobs.findByDelivery(market, deliveryId))?.assignment?.courierId).toBe(
      courierId(1),
    );
    const off = setUp({ state: 'off' });
    const idle = await off.check.execute(system, {});
    expect(idle.ok && idle.value.ran).toBe(false);
    expect(off.watch.records.size).toBe(0);
  });

  it('closes the record once the delivery ended', async () => {
    const t = setUp();
    await t.check.execute(system, {});
    t.facts.book(deliveryId, { status: 'DELIVERED' });
    t.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    await t.check.execute(system, {});
    expect(t.watch.records.get(deliveryId)?.closed).toBe(true);
  });

  it('lists alerts for the board and lets a dispatcher rescue in one click', async () => {
    const t = setUp({ autoRescue: { ...base.etaWatch.autoRescue, state: 'shadow' } });
    await t.check.execute(system, {});
    const view = await t.view.execute(admin, {});
    expect(view.ok && view.value.items.map((item) => item.deliveryId)).toEqual([deliveryId]);

    const options = await t.options.execute(admin, { deliveryId });
    expect(options.ok && options.value).toMatchObject({
      rescuable: true,
      suggestedCourierId: courierId(2),
      current: { courierId: courierId(1) },
    });
    expect(options.ok && (options.value.candidates[0]?.gainMinutes ?? 0)).toBeGreaterThan(0);

    const moved = await t.rescue.execute(admin, {
      deliveryId,
      courierId: courierId(2),
      vehicle: 'car',
    });
    expect(moved.ok).toBe(true);
    expect(t.audit.actions()).toContain('dispatch.job.rescued');
    expect(t.watch.records.get(deliveryId)?.lastRescue?.method).toBe('manual');

    // After pickup the parcel stays with its courier.
    const job = (await t.jobs.findByDelivery(market, deliveryId)) as DispatchJob;
    t.jobs.jobs.set(`${marketId}|${job.id}`, { ...job, status: 'COLLECTED' });
    const refused = await t.rescue.execute(admin, {
      deliveryId,
      courierId: courierId(2),
      vehicle: 'car',
    });
    expect(!refused.ok && refused.error.code).toBe('dispatch.rescue-not-possible');
    const closed = await t.options.execute(admin, { deliveryId });
    expect(closed.ok && closed.value).toMatchObject({ rescuable: false, reason: 'collected' });
  });

  it('refuses the system actor on the admin routes and an admin on the watch', async () => {
    const t = setUp();
    const view = await t.view.execute(system, {});
    expect(!view.ok && view.error.code).toBe('access.denied');
    const check = await t.check.execute(admin, {});
    expect(!check.ok && check.error.code).toBe('access.denied');
  });
});

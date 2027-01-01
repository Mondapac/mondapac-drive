import { Temporal, type CallContext, type Id } from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import {
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  RecordingOutbox,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  courierId,
  dispatchSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { InMemoryCouriers } from '../../../../../test/support/dispatch-couriers';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import type { AvailableCourier } from '../../domain/matching';
import { openDispatchJob, type DispatchJob } from '../../domain/dispatch-job';
import {
  KeepOrderTogether,
  type OrderGroupFacts,
  type OrderGroups,
} from './keep-order-together.use-case';

const now = Temporal.Instant.from('2027-01-02T01:00:00Z');
const delivery = (n: number) => `0190a000-0000-7000-8000-0000000001${n}0` as Id<'Delivery'>;

class FixedGroups implements OrderGroups {
  constructor(public group: OrderGroupFacts) {}
  groupOf(): Promise<OrderGroupFacts> {
    return Promise.resolve(this.group);
  }
}

describe.each([[AU], [ZZ]])('keep a multi-seller order with one courier in %s', (marketId) => {
  const market = testMarketContext(marketId, 'mondapac');
  const system: CallContext = testCallContext(market, 'system');

  /** Courier 1 on shift in a cold-chain car that carries three parts, and more. */
  const car = (overrides: Partial<AvailableCourier['vehicle']> = {}): AvailableCourier => ({
    courierId: courierId(1),
    vehicle: {
      type: 'car',
      maxWeightGrams: 50_000,
      maxVolumeLitres: 200,
      temperatures: ['ambient', 'chilled', 'frozen'],
      ...overrides,
    },
    serviceAreaCodes: ['area-1'],
    idleSince: now,
    employed: false,
    busy: true,
  });

  function setUp(
    mode: OrderGroupFacts['mode'],
    parts = 3,
    vehicle: Partial<AvailableCourier['vehicle']> | null = {},
  ) {
    const couriers = new InMemoryCouriers();
    if (vehicle !== null) couriers.put(market, car(vehicle), 100);
    const jobs = new InMemoryDispatchJobs();
    const outbox = new RecordingOutbox();
    const unitOfWork = new FakeUnitOfWork(outbox);
    const ids = Array.from({ length: parts }, (_, i) => delivery(i + 1));
    ids.forEach((deliveryId, i) => {
      const job = openDispatchJob(
        {
          id: `0190a000-0000-7000-8000-0000000002${i}0` as Id<'DispatchJob'>,
          marketId,
          deliveryId,
          requirements: requirements(),
          stops: stops(),
          deliveryVersion: 1,
        },
        now,
        dispatchSettings.get(marketId),
      );
      const stored: DispatchJob =
        i === 0
          ? {
              ...job,
              status: 'ASSIGNED',
              assignment: { courierId: courierId(1), vehicle: 'car', method: 'offer', at: now },
            }
          : job;
      jobs.jobs.set(`${marketId}|${stored.id}`, stored);
    });
    const groups = new FixedGroups({ mode, parts: ids.map((deliveryId) => ({ deliveryId })) });
    const keep = new KeepOrderTogether(openGate(), {
      jobs,
      groups,
      couriers,
      outbox,
      unitOfWork,
      clock: new FixedClock(now),
    });
    const jobOf = async (n: number) => (await jobs.findByDelivery(market, delivery(n)))!;
    return { keep, jobs, outbox, groups, jobOf };
  }

  it('gives the other parts to the courier who took the first (mode on)', async () => {
    const { keep, outbox, jobOf } = setUp('on');
    const result = await keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) });
    expect(result).toEqual({ ok: true, value: 2 });
    for (const n of [2, 3]) {
      const job = await jobOf(n);
      expect(job.status).toBe('ASSIGNED');
      expect(job.assignment).toMatchObject({
        courierId: courierId(1),
        vehicle: 'car',
        method: 'direct',
      });
    }
    expect(outbox.events.length).toBeGreaterThanOrEqual(2);
  });

  it('only counts in shadow, and does nothing when off', async () => {
    const shadow = setUp('shadow');
    expect(
      await shadow.keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 2 });
    expect((await shadow.jobOf(2)).status).toBe('OFFERING');
    expect(shadow.outbox.events).toEqual([]);

    const off = setUp('off');
    expect(
      await off.keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 0 });
  });

  it('leaves a manual-only part and a stale event alone', async () => {
    const { keep, jobs, jobOf } = setUp('on');
    const manual = await jobOf(2);
    jobs.jobs.set(`${marketId}|${manual.id}`, { ...manual, manualOnly: true });
    // Another courier: the event is stale, nothing moves.
    expect(
      await keep.execute(system, { deliveryId: delivery(1), courierId: courierId(2) }),
    ).toEqual({ ok: true, value: 0 });
    expect(
      await keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 1 });
    expect((await jobOf(2)).status).toBe('OFFERING');
    expect((await jobOf(3)).status).toBe('ASSIGNED');
  });

  it('gives nothing a vehicle cannot keep cold, or to a courier fleet no longer finds', async () => {
    const ambientOnly = setUp('on', 3, { temperatures: ['ambient'] });
    expect(
      await ambientOnly.keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 0 });
    expect((await ambientOnly.jobOf(2)).status).toBe('OFFERING');

    const offShift = setUp('on', 3, null);
    expect(
      await offShift.keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 0 });
  });

  it('stops when the parts together outweigh the vehicle', async () => {
    // Each part weighs 5 kg: 12 kg takes the lead part and one more, not the third.
    const { keep, jobOf } = setUp('on', 3, { maxWeightGrams: 12_000 });
    expect(
      await keep.execute(system, { deliveryId: delivery(1), courierId: courierId(1) }),
    ).toEqual({ ok: true, value: 1 });
    expect((await jobOf(2)).status).toBe('ASSIGNED');
    expect((await jobOf(3)).status).toBe('OFFERING');
  });

  it('is for the system actor only', async () => {
    const { keep } = setUp('on');
    await expectSystemOnly(marketId === AU ? 'AU' : 'ZZ', (context) =>
      keep.execute(context, { deliveryId: delivery(1), courierId: courierId(1) }),
    );
  });
});

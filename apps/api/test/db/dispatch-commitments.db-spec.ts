import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import {
  openDispatchJob,
  recordAssignment,
  sendWave,
  sweep,
} from '../../src/modules/dispatch/domain/dispatch-job';
import { PrismaDispatchJobRepository } from '../../src/modules/dispatch/infrastructure/prisma-dispatch-job.repository';
import { courierId, dispatchSettings, requirements, stops } from '../support/dispatch-markets';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Handoff 82: `commitments` on PostgreSQL as the application role, for both Market fixtures:
// the couriers holding a pending, unexpired offer, and each courier's assigned deliveries,
// oldest assignment first (soon-free couriers and stacking read them).

const at = Temporal.Instant.from('2026-11-02T08:00:00Z');
const newId = <K extends string>() => ids.next<K>();

describe('dispatch commitments (database integration, handoff 82)', () => {
  let db: Persistence;
  let jobs: PrismaDispatchJobRepository;

  beforeAll(() => {
    db = createPersistence();
    jobs = new PrismaDispatchJobRepository(db.service);
  });

  afterAll(async () => {
    await db.close();
  });

  const inUnit = <T>(market: MarketContext, work: () => Promise<T>, readOnly = false) =>
    db.unitOfWork.run(
      market,
      async () => ({ ok: true as const, value: await work() }),
      readOnly ? { readOnly: true } : {},
    );

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const settings = dispatchSettings.get(market.marketId);
    const base = 120 + TEST_MARKETS.indexOf(code) * 10;
    const open = () =>
      openDispatchJob(
        {
          id: newId<'DispatchJob'>(),
          marketId: market.marketId,
          deliveryId: newId<'Delivery'>(),
          requirements: requirements(),
          stops: stops(),
          deliveryVersion: 1,
        },
        at,
        settings,
      );

    it('lists offered couriers and assigned deliveries, oldest first', async () => {
      const carrier = courierId(base);
      const offered = courierId(base + 1);
      const idle = courierId(base + 2);
      const first = recordAssignment(open(), carrier, at).job;
      const second = recordAssignment(open(), carrier, at.add({ minutes: 2 })).job;
      const waved = sendWave(
        sweep(open(), at, settings).job,
        [{ courierId: offered, vehicle: 'car', distanceMetres: 10 }],
        at,
        settings,
        () => newId<'DispatchOffer'>(),
      ).job;
      for (const job of [second, first]) await inUnit(market, () => jobs.insert(market, job));
      const raw = { ...waved, offers: [] };
      await inUnit(market, () => jobs.insert(market, raw));
      await inUnit(market, () => jobs.update(market, { ...waved, version: raw.version + 1 }));

      const read = await inUnit(
        market,
        () => jobs.commitments(market, [carrier, offered, idle], at),
        true,
      );
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect([...read.value.offered]).toEqual([offered]);
      expect(read.value.assigned.get(carrier)).toEqual({
        deliveryIds: [first.deliveryId, second.deliveryId],
        onRoute: false,
      });
      expect(read.value.assigned.has(idle)).toBe(false);

      // An expired offer no longer commits the courier.
      const later = await inUnit(
        market,
        () => jobs.commitments(market, [offered], at.add({ hours: 1 })),
        true,
      );
      expect(later.ok && later.value.offered.size).toBe(0);
    });
  });
});

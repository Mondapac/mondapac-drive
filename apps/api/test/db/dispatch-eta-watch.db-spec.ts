import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import {
  assignManually,
  openDispatchJob,
  recordCollection,
} from '../../src/modules/dispatch/domain/dispatch-job';
import type { WatchRecord } from '../../src/modules/dispatch/domain/eta-watch';
import { PrismaDispatchJobRepository } from '../../src/modules/dispatch/infrastructure/prisma-dispatch-job.repository';
import { PrismaEtaWatchRepository } from '../../src/modules/dispatch/infrastructure/prisma-eta-watch.repository';
import { courierId, dispatchSettings, requirements, stops } from '../support/dispatch-markets';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Package 96, the delay watch's records on PostgreSQL as the application role, for both Market
// fixtures: a record round-trips with its shadow and rescue choices; alerts list only open
// at-risk and late records; a full check closes what it no longer saw; the watchable jobs are
// the open ones and collected ones whose record is not closed, cold goods first.

const at = Temporal.Instant.from('2026-12-31T22:00:00Z');
const newId = <K extends string>() => ids.next<K>();

describe('the delay watch records (database integration)', () => {
  let db: Persistence;
  let jobs: PrismaDispatchJobRepository;
  let watch: PrismaEtaWatchRepository;

  beforeAll(() => {
    db = createPersistence();
    jobs = new PrismaDispatchJobRepository(db.service);
    watch = new PrismaEtaWatchRepository(db.service);
  });

  afterAll(async () => {
    await db.close();
  });

  const inUnit = <T>(market: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(market, async () => ({ ok: true as const, value: await work() }));
  const value = async <T>(result: Promise<{ ok: boolean; value?: T }>): Promise<T> => {
    const done = await result;
    if (!done.ok) throw new Error('unit failed');
    return done.value as T;
  };

  const record = (
    deliveryId: Id<'Delivery'>,
    overrides: Partial<WatchRecord> = {},
  ): WatchRecord => ({
    deliveryId,
    state: 'at-risk',
    phase: 'to-pickup',
    dueAt: at.add({ minutes: 30 }),
    predictedAt: at.add({ minutes: 28 }),
    courierId: courierId(1),
    temperature: 'ambient',
    legSeconds: 600,
    since: at,
    checkedAt: at,
    notifiedRecipient: false,
    notifiedMerchant: true,
    shadowRescue: { courierId: courierId(2), gainMinutes: 7, at },
    lastRescue: null,
    autoRescues: 0,
    closed: false,
    ...overrides,
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const settings = dispatchSettings.get(market.marketId);

    it('saves, reads back, lists alerts and closes the unseen', async () => {
      const risky = newId<'Delivery'>();
      const fine = newId<'Delivery'>();
      const later = at.add({ seconds: 90 });
      await value(
        inUnit(market, () =>
          watch.save(market, [
            record(risky),
            record(fine, { state: 'on-track', since: null, shadowRescue: null }),
          ]),
        ),
      );
      const read = await value(inUnit(market, () => watch.find(market, [risky, fine])));
      expect(read.get(risky)).toEqual(record(risky));
      const alerts = await value(inUnit(market, () => watch.alerts(market, 500)));
      expect(alerts.map((r) => r.deliveryId)).toContain(risky);
      expect(alerts.map((r) => r.deliveryId)).not.toContain(fine);

      // A rescue on the next check: replaced in place.
      const moved = record(risky, {
        checkedAt: later,
        shadowRescue: null,
        lastRescue: { courierId: courierId(3), at: later, method: 'manual' },
      });
      await value(inUnit(market, () => watch.save(market, [moved])));
      expect((await value(inUnit(market, () => watch.find(market, [risky])))).get(risky)).toEqual(
        moved,
      );
      expect(
        Temporal.Instant.compare(
          (await value<Temporal.Instant | undefined>(
            inUnit(market, () => watch.lastCheck(market)),
          ))!,
          later,
        ),
      ).toBeGreaterThanOrEqual(0);

      // `fine` was not seen at `later`: closed.
      await value(inUnit(market, () => watch.closeUnseen(market, later)));
      const after = await value(inUnit(market, () => watch.find(market, [risky, fine])));
      expect(after.get(fine)?.closed).toBe(true);
      expect(after.get(risky)?.closed).toBe(false);
    });

    it('watches open jobs and collected ones not closed, cold goods first', async () => {
      const open = (temperature: 'ambient' | 'frozen') =>
        openDispatchJob(
          {
            id: newId<'DispatchJob'>(),
            marketId: market.marketId,
            deliveryId: newId<'Delivery'>(),
            requirements: requirements({ temperature }),
            stops: stops(),
            deliveryVersion: 1,
          },
          at,
          settings,
        );
      const ambient = open('ambient');
      const frozen = open('frozen');
      const done = open('ambient');
      await value(
        inUnit(market, async () => {
          await jobs.insert(market, ambient);
          await jobs.insert(market, frozen);
          await jobs.insert(market, done);
          await jobs.update(market, assignManually(done, courierId(9), 'car', at).job);
        }),
      );
      const stored = await value(inUnit(market, () => jobs.findById(market, done.id)));
      await value(
        inUnit(market, () => jobs.update(market, recordCollection(stored, courierId(9), at).job)),
      );
      const since = at.subtract({ hours: 24 });
      const listed = await value(inUnit(market, () => watch.watchableJobs(market, since, 2000)));
      expect(listed).toEqual(expect.arrayContaining([ambient.id, frozen.id, done.id]));
      expect(listed.indexOf(frozen.id)).toBeLessThan(listed.indexOf(ambient.id));

      await value(
        inUnit(market, () =>
          watch.save(market, [record(done.deliveryId, { closed: true, shadowRescue: null })]),
        ),
      );
      const again = await value(inUnit(market, () => watch.watchableJobs(market, since, 2000)));
      expect(again).not.toContain(done.id);
      expect(again).toContain(ambient.id);
    });
  });
});

import { Temporal, type MarketContext } from '@mondapac-drive/shared-kernel';
import { openDispatchJob, sendWave, sweep } from '../../src/modules/dispatch/domain/dispatch-job';
import type { DispatchPause } from '../../src/modules/dispatch/domain/smart-dispatch';
import { PrismaDispatchJobRepository } from '../../src/modules/dispatch/infrastructure/prisma-dispatch-job.repository';
import {
  PrismaDispatchPauseRepository,
  PrismaRoutingUsageRepository,
} from '../../src/modules/dispatch/infrastructure/prisma-smart-dispatch.repositories';
import { NamedStatementRefusedError } from '../../src/platform/unit-of-work/errors';
import { courierId, dispatchSettings, requirements, stops } from '../support/dispatch-markets';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Package 81 (Hassan L1, L5 and the Google counter of package 80), on PostgreSQL as the
// application role, for both Market fixtures:
// - `lockCouriers` (named statement `dispatch.lock-couriers`): a second unit locking the same
//   courier waits until the first commits, and its busy guard then sees the first's offer;
//   another courier does not wait; a read-only unit is refused.
// - `dispatch.routing_usage`: concurrent takes never pass the cap; months and Markets apart.
// - lapsed pauses are found and ended once.

const at = Temporal.Instant.from('2026-11-02T08:00:00Z');
const newId = <K extends string>() => ids.next<K>();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A year no other run used: usage rows stay in the shared test database. */
const YEAR = String(2100 + Math.floor(Math.random() * 7800));

describe('dispatch hardening (database integration)', () => {
  let db: Persistence;
  let jobs: PrismaDispatchJobRepository;
  let usage: PrismaRoutingUsageRepository;
  let pauses: PrismaDispatchPauseRepository;

  beforeAll(() => {
    db = createPersistence();
    jobs = new PrismaDispatchJobRepository(db.service);
    usage = new PrismaRoutingUsageRepository(db.service);
    pauses = new PrismaDispatchPauseRepository(db.service);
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

    it('makes a second unit locking the same courier wait for the first, then see its offer', async () => {
      const courier = courierId(200 + TEST_MARKETS.indexOf(code));
      const job = openDispatchJob(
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
      await inUnit(market, () => jobs.insert(market, job));
      const offered = sendWave(
        sweep(job, at, settings).job,
        [{ courierId: courier, vehicle: 'car', distanceMetres: 10 }],
        at,
        settings,
        () => newId<'DispatchOffer'>(),
      ).job;

      const steps: string[] = [];
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const first = inUnit(market, async () => {
        await jobs.lockCouriers(market, [courier]);
        steps.push('first locked');
        await held;
        await jobs.update(market, offered);
        steps.push('first offered');
      });
      while (!steps.includes('first locked')) await pause(10);

      const second = inUnit(market, async () => {
        await jobs.lockCouriers(market, [courier]);
        steps.push('second locked');
        return jobs.busyCouriers(market, [courier], at);
      });
      // Another courier is not held up by the first unit.
      const other = await inUnit(market, () => jobs.lockCouriers(market, [courierId(250)]));
      expect(other.ok).toBe(true);
      await pause(300);
      expect(steps).toEqual(['first locked']);

      release();
      expect((await first).ok).toBe(true);
      const busy = await second;
      expect(steps).toEqual(['first locked', 'first offered', 'second locked']);
      expect(busy.ok && [...busy.value]).toEqual([courier]);
    });

    it('refuses the lock in a read-only unit', async () => {
      await expect(
        inUnit(market, () => jobs.lockCouriers(market, [courierId(1)]), true),
      ).rejects.toBeInstanceOf(NamedStatementRefusedError);
    });

    it('never counts past the cap, however many processes take at once', async () => {
      const month = `${YEAR}-0${1 + TEST_MARKETS.indexOf(code)}`;
      const takes = await Promise.all(
        Array.from({ length: 12 }, () =>
          inUnit(market, () =>
            usage.take(market, { month, provider: 'google', elements: 2, cap: 15 }),
          ),
        ),
      );
      expect(takes.filter((take) => take.ok && take.value)).toHaveLength(7);
      const used = await inUnit(market, () => usage.used(market, month, 'google'), true);
      expect(used.ok && used.value).toBe(14);
      // The last element still fits; more does not, nor more than the cap at once.
      const one = await inUnit(market, () =>
        usage.take(market, { month, provider: 'google', elements: 1, cap: 15 }),
      );
      const over = await inUnit(market, () =>
        usage.take(market, { month, provider: 'google', elements: 1, cap: 15 }),
      );
      const huge = await inUnit(market, () =>
        usage.take(market, { month: `${YEAR}-12`, provider: 'google', elements: 20, cap: 15 }),
      );
      expect([one.ok && one.value, over.ok && over.value, huge.ok && huge.value]).toEqual([
        true,
        false,
        false,
      ]);
      // Another month starts from nothing.
      const next = await inUnit(market, () =>
        usage.take(market, { month: `${YEAR}-11`, provider: 'google', elements: 15, cap: 15 }),
      );
      expect(next.ok && next.value).toBe(true);
    });

    it('finds the pauses whose resume time came and ends each once', async () => {
      const lapsed: DispatchPause = {
        id: newId<'DispatchPause'>(),
        serviceAreaCode: null,
        reason: 'Lunch check',
        pausedBy: 'system',
        pausedAt: at,
        resumeAt: at.add({ minutes: 10 }),
        endedAt: null,
      };
      const open: DispatchPause = { ...lapsed, id: newId<'DispatchPause'>(), resumeAt: null };
      await inUnit(market, async () => {
        await pauses.insert(market, lapsed);
        await pauses.insert(market, open);
      });
      const now = at.add({ minutes: 10 });
      const found = await inUnit(market, () => pauses.lapsed(market, now, 50), true);
      const foundIds = found.ok ? found.value.map((p) => p.id) : [];
      expect(foundIds).toContain(lapsed.id);
      expect(foundIds).not.toContain(open.id);

      const ended = await inUnit(market, () => pauses.end(market, lapsed.id, 'system', now));
      const again = await inUnit(market, () => pauses.end(market, lapsed.id, 'system', now));
      expect([ended.ok && ended.value, again.ok && again.value]).toEqual([true, false]);
      const after = await inUnit(market, () => pauses.lapsed(market, now, 50), true);
      expect(after.ok && after.value.map((p) => p.id)).not.toContain(lapsed.id);
    });
  });
});

import {
  geoPoint,
  ok,
  parseId,
  Temporal,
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
  FakeDeliveryFacts,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  RecordingAudit,
  RecordingOutbox,
  makeAdvancer,
  InMemoryPauses,
  InMemoryHolds,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  courier,
  courierId,
  dispatchSettings,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BOARD_JOB_STATUSES } from '../../domain/board';

import type { BoardJob, DispatchBoardReads } from '../ports';
import { OpenDispatchJob } from './open-dispatch-job.use-case';
import { SUGGESTION_LIMIT, SuggestCouriers } from './suggest-couriers.use-case';
import { MAX_BOARD_JOBS, ViewDispatchBoard } from './view-dispatch-board.use-case';

const start = Temporal.Instant.from('2026-12-12T08:00:00Z');
const deliveryId = '0190a000-0000-7000-8000-0000000000d1' as Id<'Delivery'>;

function delivered(n: number): EventDelivery {
  const id = parseId<'event'>(`0190b000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!id.ok) throw new Error('bad id');
  return { eventId: id.value, subscriber: 'dispatch.test', attempt: 1 };
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('dispatch board use cases in %s (handoff 63)', (_code, marketId: MarketId) => {
  const settings = dispatchSettings.get(marketId);
  const market = testMarketContext(marketId, 'mondapac');
  const system = testCallContext(market, 'system');
  const signedIn = (population: 'courier' | 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '0190c000-0000-7000-8000-0000000000ad' as never,
        sessionId: '0190c000-0000-7000-8000-000000000001' as never,
        merchantId: null,
      }),
      `board-${population}-0001`,
    );
  const dispatcher = signedIn('admin');
  const courierCall = signedIn('courier');

  describe('ViewDispatchBoard', () => {
    function board(jobs: readonly BoardJob[]) {
      const openJobs = jest.fn(() => Promise.resolve(jobs));
      const reads: DispatchBoardReads = { openJobs };
      const unitOfWork = {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as UnitOfWork;
      return {
        openJobs,
        view: new ViewDispatchBoard(openGate(), {
          reads,
          settings: dispatchSettings,
          pauses: new InMemoryPauses(),
          holds: new InMemoryHolds(),
          unitOfWork,
          clock: new FixedClock(start),
        }),
      };
    }
    const job = (n: number): BoardJob => ({
      deliveryId: `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Delivery'>,
      status: 'OFFERING',
      round: 1,
      opensAt: start,
      temperature: 'ambient',
      pickup: geoPoint(-27.47, 153.02),
      pendingOffers: [{ courierId: courierId(1), expiresAt: start.add({ seconds: 20 }) }],
      assignment: null,
      serviceAreaCode: 'area-1',
      manualOnly: false,
      parked: false,
      suggestion: null,
    });

    it("answers the open jobs with the Market's own timers", async () => {
      const { view, openJobs } = board([job(1)]);

      const result = await view.execute(dispatcher, {});

      expect(result).toEqual(
        ok({
          settings: {
            offerTimeoutSeconds: settings.offerTimeoutSeconds,
            maxRounds: settings.maxRounds,
            onDemandTargetMinutes: settings.onDemandTargetMinutes,
            mode: 'automatic',
            scoring: settings.smart.scoring,
            employeeDirect: settings.smart.employeeDirect,
          },
          jobs: [{ ...job(1), mode: { mode: 'automatic', cause: 'market' } }],
          truncated: false,
          pauses: [],
          heldCouriers: [],
        }),
      );
      expect(openJobs).toHaveBeenCalledWith(market, BOARD_JOB_STATUSES, MAX_BOARD_JOBS + 1);
    });

    it('says when there were more jobs than it answers', async () => {
      const many = Array.from({ length: MAX_BOARD_JOBS + 1 }, (_, i) => job(i + 1));
      const result = await board(many).view.execute(dispatcher, {});
      expect(result.ok && result.value.jobs.length).toBe(MAX_BOARD_JOBS);
      expect(result.ok && result.value.truncated).toBe(true);
    });

    it('refuses a courier and the system actor', async () => {
      const { view } = board([]);
      for (const caller of [courierCall, system]) {
        const result = await view.execute(caller, {});
        expect(!result.ok && result.error.code).toBe('access.denied');
      }
    });
  });

  describe('SuggestCouriers', () => {
    function setUp() {
      const gate = openGate();
      const clock = new FixedClock(start);
      const jobs = new InMemoryDispatchJobs();
      const outbox = new RecordingOutbox();
      const unitOfWork = new FakeUnitOfWork(outbox, new RecordingAudit());
      const couriers = new InMemoryCouriers();
      const facts = new FakeDeliveryFacts();
      const ids = new SequenceIdGenerator(clock);
      const advancer = makeAdvancer(
        jobs,
        dispatchSettings,
        couriers,
        couriers,
        facts,
        outbox,
        unitOfWork,
        ids,
        clock,
      );
      facts.book(deliveryId);
      return {
        jobs,
        couriers,
        open: new OpenDispatchJob(gate, {
          jobs,
          facts,
          settings: dispatchSettings,
          unitOfWork,
          ids,
          clock,
          advancer,
        }),
        suggest: new SuggestCouriers(gate, {
          jobs,
          availability: couriers,
          proximity: couriers,
          settings: dispatchSettings,
          unitOfWork,
        }),
      };
    }

    it('suggests the nearest fitting couriers, marking those offered the delivery now', async () => {
      const t = setUp();
      for (let n = 1; n <= SUGGESTION_LIMIT + 2; n += 1)
        t.couriers.put(market, courier(n), n * 300);
      t.couriers.put(market, courier(40), settings.searchRadiusMetres + 1);
      await t.open.execute(system, { delivery: delivered(1), deliveryId, deliveryVersion: 1 });

      const result = await t.suggest.execute(dispatcher, { deliveryId });

      expect(result.ok).toBe(true);
      const list = result.ok ? result.value : [];
      expect(list.map((s) => s.courierId)).toEqual(
        Array.from({ length: SUGGESTION_LIMIT }, (_, i) => courierId(i + 1)),
      );
      // The first wave went to the nearest `waveSize` couriers.
      expect(list.filter((s) => s.offeredNow).map((s) => s.courierId)).toEqual(
        Array.from({ length: settings.waveSize }, (_, i) => courierId(i + 1)),
      );
      expect(list[0]).toMatchObject({ vehicle: 'car', coldBox: true, distanceMetres: 300 });
    });

    it('answers not found for an unknown or malformed delivery, and nothing once cancelled', async () => {
      const t = setUp();
      t.couriers.put(market, courier(1), 300);
      const unknown = await t.suggest.execute(dispatcher, {
        deliveryId: '0190a000-0000-7000-8000-0000000000ff',
      });
      expect(!unknown.ok && unknown.error.code).toBe('dispatch.not-found');
      const malformed = await t.suggest.execute(dispatcher, { deliveryId: 'nope' });
      expect(!malformed.ok && malformed.error.code).toBe('dispatch.not-found');

      await t.open.execute(system, { delivery: delivered(2), deliveryId, deliveryVersion: 1 });
      const job = (await t.jobs.findByDelivery(market, deliveryId))!;
      t.jobs.jobs.set(`${market.marketId}|${job.id}`, { ...job, status: 'CANCELLED' });
      expect(await t.suggest.execute(dispatcher, { deliveryId })).toEqual(ok([]));
    });

    it('refuses a courier', async () => {
      const t = setUp();
      const result = await t.suggest.execute(courierCall, { deliveryId });
      expect(!result.ok && result.error.code).toBe('access.denied');
    });
  });
});

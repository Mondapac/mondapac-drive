import { Logger } from '@nestjs/common';
import { ok, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { MetricsRegistry } from '../../../../platform/metrics/metrics-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  reportFleetMetricsJob,
  watchStuckJobsJob,
} from '../../presentation/jobs/fleet-monitoring.jobs';
import type { FleetHealthReads, OpenCourierJob } from '../ports';
import { ReadFleetHealth, STUCK_JOB_HOURS, STUCK_JOBS_NAMED } from './read-fleet-health.use-case';

const NOW = Temporal.Instant.from('2026-12-06T12:00:00Z');
const DELIVERY = '01990000-0000-7000-8000-0000000000d1' as Id<'Delivery'>;

describe.each(TEST_MARKET_IDS)('fleet monitoring in market %s (handoff 58)', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');

  function setUp(stuck: { total: number; oldest: OpenCourierJob[] }) {
    const openJobs = jest.fn(() => Promise.resolve(stuck));
    const reads: FleetHealthReads = {
      couriersOnShift: () => Promise.resolve({ online: 3, on_delivery: 2 }),
      openJobsAssignedBefore: openJobs,
    };
    const unitOfWork = {
      run: (_market: unknown, work: () => Promise<unknown>) => work(),
    } as unknown as UnitOfWork;
    const read = new ReadFleetHealth(openGate(), {
      reads,
      unitOfWork,
      clock: { now: () => NOW },
    });
    return { read, openJobs };
  }

  it(`counts couriers on shift and jobs open more than ${STUCK_JOB_HOURS} hours`, async () => {
    const assignedAt = NOW.subtract({ hours: 13 });
    const { read, openJobs } = setUp({ total: 1, oldest: [{ deliveryId: DELIVERY, assignedAt }] });

    const result = await read.execute(system, {});

    expect(result).toEqual(
      ok({
        onShift: { online: 3, on_delivery: 2 },
        stuckJobs: 1,
        oldestStuck: [{ deliveryId: DELIVERY, assignedAt }],
      }),
    );
    expect(openJobs).toHaveBeenCalledWith(
      market,
      NOW.subtract({ hours: STUCK_JOB_HOURS }),
      STUCK_JOBS_NAMED,
    );
  });

  it('is for the system actor only', async () => {
    const { read } = setUp({ total: 0, oldest: [] });
    await expectSystemOnly(code as 'AU' | 'ZZ', (context) => read.execute(context, {}));
  });

  it('reports couriers on shift per state as gauges, 0 for a state with none', async () => {
    const metrics = new MetricsRegistry();
    const { read } = setUp({ total: 0, oldest: [] });

    await reportFleetMetricsJob(read, metrics).run(system as never);

    const text = metrics.render();
    expect(text).toContain(`drive_couriers_on_shift{market="${code}",shift="online"} 3`);
    expect(text).toContain(`drive_couriers_on_shift{market="${code}",shift="on_delivery"} 2`);
    expect(text).toContain(`drive_couriers_on_shift{market="${code}",shift="paused"} 0`);
    expect(text).not.toContain('shift="offline"');
  });

  describe('the stuck-job watch', () => {
    let errors: jest.SpyInstance;
    const lines = () =>
      errors.mock.calls.map((call) => (call as unknown[])[0] as Record<string, unknown>);
    beforeEach(() => {
      errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => errors.mockRestore());

    it('logs one alert line per stuck job, with ids and the time only, and sets the gauge', async () => {
      const metrics = new MetricsRegistry();
      const assignedAt = NOW.subtract({ hours: 13 });
      const { read } = setUp({ total: 1, oldest: [{ deliveryId: DELIVERY, assignedAt }] });

      await watchStuckJobsJob(read, metrics).run(system as never);

      expect(errors).toHaveBeenCalledTimes(1);
      expect(lines()[0]).toEqual({
        msg: 'fleet.courier-job-stuck',
        alert: true,
        marketId: code,
        deliveryId: DELIVERY,
        assignedAt: assignedAt.toString(),
        runbook: 'stuck-courier.md',
      });
      expect(metrics.render()).toContain(`drive_courier_jobs_stuck{market="${code}"} 1`);
    });

    it('adds one summary line when more jobs are stuck than it names', async () => {
      const assignedAt = NOW.subtract({ hours: 20 });
      const { read } = setUp({ total: 70, oldest: [{ deliveryId: DELIVERY, assignedAt }] });

      await watchStuckJobsJob(read, new MetricsRegistry()).run(system as never);

      expect(lines().map((line) => line.msg)).toEqual([
        'fleet.courier-job-stuck',
        'fleet.courier-jobs-stuck-more',
      ]);
      expect(lines()[1]).toMatchObject({ alert: true, total: 70, named: 1 });
    });

    it('logs nothing when no job is stuck, and sets the gauge to 0', async () => {
      const metrics = new MetricsRegistry();
      const { read } = setUp({ total: 0, oldest: [] });

      await watchStuckJobsJob(read, metrics).run(system as never);

      expect(errors).not.toHaveBeenCalled();
      expect(metrics.render()).toContain(`drive_courier_jobs_stuck{market="${code}"} 0`);
    });
  });
});

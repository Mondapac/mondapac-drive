import { ok, Temporal } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { MetricsRegistry } from '../../../../platform/metrics/metrics-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { reportDispatchMetricsJob } from '../../presentation/jobs/report-dispatch-metrics.job';
import type { AssignmentTiming, DispatchHealthReads } from '../ports';
import {
  HEALTH_WINDOW_MINUTES,
  MAX_TIMED_ASSIGNMENTS,
  percentile,
  ReadDispatchHealth,
  WATCHED_JOB_STATUSES,
} from './read-dispatch-health.use-case';

const NOW = Temporal.Instant.from('2026-12-06T12:00:00Z');

function timing(seconds: number): AssignmentTiming {
  const readyAt = NOW.subtract({ minutes: 30 });
  return { readyAt, assignedAt: readyAt.add({ seconds }) };
}

describe('percentile', () => {
  it('takes the nearest rank', () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(sorted, 0.5)).toBe(5);
    expect(percentile(sorted, 0.9)).toBe(9);
    expect(percentile([7], 0.9)).toBe(7);
  });
});

describe.each(TEST_MARKET_IDS)('dispatch monitoring in market %s (handoff 58)', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');

  function setUp(timings: AssignmentTiming[]) {
    const calls = {
      offersSentSince: jest.fn(() => Promise.resolve({ ACCEPTED: 6, DECLINED: 2, EXPIRED: 2 })),
      assignedSince: jest.fn(() => Promise.resolve(timings)),
      jobsByStatus: jest.fn(() => Promise.resolve({ OFFERING: 4, EXHAUSTED: 1 })),
    };
    const reads: DispatchHealthReads = calls;
    const unitOfWork = {
      run: (_market: unknown, work: () => Promise<unknown>) => work(),
    } as unknown as UnitOfWork;
    return {
      read: new ReadDispatchHealth(openGate(), { reads, unitOfWork, clock: { now: () => NOW } }),
      calls,
    };
  }

  it('counts offers per status, assignments and their timings over the window', async () => {
    const { read, calls } = setUp([timing(30), timing(90), timing(10), timing(600)]);

    const result = await read.execute(system, {});

    expect(result).toEqual(
      ok({
        offers: { PENDING: 0, ACCEPTED: 6, DECLINED: 2, EXPIRED: 2, WITHDRAWN: 0 },
        assigned: 4,
        timeToAssign: { p50Seconds: 30, p90Seconds: 600, maxSeconds: 600 },
        openJobs: { WAITING: 0, OFFERING: 4, EXHAUSTED: 1 },
      }),
    );
    const since = NOW.subtract({ minutes: HEALTH_WINDOW_MINUTES });
    expect(calls.offersSentSince).toHaveBeenCalledWith(market, since);
    expect(calls.assignedSince).toHaveBeenCalledWith(market, since, MAX_TIMED_ASSIGNMENTS);
    expect(calls.jobsByStatus).toHaveBeenCalledWith(market, WATCHED_JOB_STATUSES);
  });

  it('has no timings when nothing was assigned', async () => {
    const { read } = setUp([]);
    const result = await read.execute(system, {});
    expect(result.ok && result.value.timeToAssign).toBeNull();
  });

  it('is for the system actor only', async () => {
    const { read } = setUp([]);
    await expectSystemOnly(code as 'AU' | 'ZZ', (context) => read.execute(context, {}));
  });

  it('reports the snapshot as gauges', async () => {
    const metrics = new MetricsRegistry();
    const { read } = setUp([timing(30), timing(90)]);

    await reportDispatchMetricsJob(read, metrics).run(system as never);

    const text = metrics.render();
    expect(text).toContain(`drive_dispatch_offers_recent{market="${code}",status="ACCEPTED"} 6`);
    expect(text).toContain(`drive_dispatch_offers_recent{market="${code}",status="PENDING"} 0`);
    expect(text).toContain(`drive_dispatch_assignments_recent{market="${code}"} 2`);
    expect(text).toContain(
      `drive_dispatch_time_to_assign_seconds{market="${code}",quantile="0.5"} 30`,
    );
    expect(text).toContain(
      `drive_dispatch_time_to_assign_seconds{market="${code}",quantile="1"} 90`,
    );
    expect(text).toContain(`drive_dispatch_jobs{market="${code}",status="EXHAUSTED"} 1`);
  });
});

import { Temporal } from '@mondapac-drive/shared-kernel';
import type { MetricsRegistry } from '../../../../platform/metrics/metrics-registry';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import {
  HEALTH_WINDOW_MINUTES,
  type ReadDispatchHealth,
} from '../../application/use-cases/read-dispatch-health.use-case';

/**
 * Every minute, per Market: dispatch figures for `/metrics` (handoff 58 item 1), so offer
 * acceptance, time to assign and jobs nobody took can be graphed and alerted on. Counts and
 * durations only.
 */
export function reportDispatchMetricsJob(
  read: ReadDispatchHealth,
  metrics: MetricsRegistry,
): JobDefinition {
  const window = `${HEALTH_WINDOW_MINUTES} minutes`;
  const offers = metrics.gauge(
    'drive_dispatch_offers_recent',
    `Offers sent in the last ${window}, by their status now`,
    ['market', 'status'],
  );
  const assigned = metrics.gauge(
    'drive_dispatch_assignments_recent',
    `Jobs assigned to a courier in the last ${window}`,
    ['market'],
  );
  const timeToAssign = metrics.gauge(
    'drive_dispatch_time_to_assign_seconds',
    `From when a job could be dispatched to its assignment, over the last ${window} (0: none)`,
    ['market', 'quantile'],
  );
  const open = metrics.gauge(
    'drive_dispatch_jobs',
    'Dispatch jobs now waiting, offering, or exhausted (no courier took it)',
    ['market', 'status'],
  );
  return {
    name: 'dispatch.report-metrics',
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context) {
      const result = await read.execute(context, {});
      if (!result.ok)
        throw new Error(`dispatch.read-dispatch-health refused: ${result.error.code}`);
      const health = result.value;
      const market = context.market.marketId;
      for (const [status, count] of Object.entries(health.offers)) {
        offers.set({ market, status }, count);
      }
      assigned.set({ market }, health.assigned);
      const timing = health.timeToAssign;
      timeToAssign.set({ market, quantile: '0.5' }, timing?.p50Seconds ?? 0);
      timeToAssign.set({ market, quantile: '0.9' }, timing?.p90Seconds ?? 0);
      timeToAssign.set({ market, quantile: '1' }, timing?.maxSeconds ?? 0);
      for (const [status, count] of Object.entries(health.openJobs)) {
        open.set({ market, status }, count);
      }
    },
  };
}

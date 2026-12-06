import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { MetricsRegistry } from '../../../../platform/metrics/metrics-registry';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import {
  STUCK_JOB_HOURS,
  type ReadFleetHealth,
} from '../../application/use-cases/read-fleet-health.use-case';
import { SHIFT_STATES } from '../../domain/shift';

const logger = new Logger('fleet.watch-stuck-jobs');

async function healthOf(read: ReadFleetHealth, context: Parameters<JobDefinition['run']>[0]) {
  const result = await read.execute(context, {});
  if (!result.ok) throw new Error(`fleet.read-fleet-health refused: ${result.error.code}`);
  return result.value;
}

/**
 * Every minute, per Market: couriers on shift by state, for `/metrics` (handoff 58 item 1).
 * Counts only.
 */
export function reportFleetMetricsJob(
  read: ReadFleetHealth,
  metrics: MetricsRegistry,
): JobDefinition {
  const onShift = metrics.gauge(
    'drive_couriers_on_shift',
    'Couriers of the Market by shift state (online, on_delivery, paused)',
    ['market', 'shift'],
  );
  return {
    name: 'fleet.report-metrics',
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context) {
      const health = await healthOf(read, context);
      for (const shift of SHIFT_STATES) {
        if (shift === 'offline') continue;
        onShift.set({ market: context.market.marketId, shift }, health.onShift[shift] ?? 0);
      }
    },
  };
}

/**
 * Every 15 minutes, per Market: the stuck-courier watch of docs/runbooks/stuck-courier.md
 * (handoff 58 item 3), which replaces running the monitoring query by hand. One error line
 * marked `alert: true` per job open more than 12 hours (the oldest 50), with the delivery id and
 * the assignment time only; and the count as a gauge.
 */
export function watchStuckJobsJob(read: ReadFleetHealth, metrics: MetricsRegistry): JobDefinition {
  const stuck = metrics.gauge(
    'drive_courier_jobs_stuck',
    `Courier jobs of the Market open more than ${STUCK_JOB_HOURS} hours after assignment`,
    ['market'],
  );
  return {
    name: 'fleet.watch-stuck-jobs',
    every: Temporal.Duration.from({ minutes: 15 }),
    async run(context) {
      const health = await healthOf(read, context);
      const marketId = context.market.marketId;
      stuck.set({ market: marketId }, health.stuckJobs);
      for (const job of health.oldestStuck) {
        logger.error({
          msg: 'fleet.courier-job-stuck',
          alert: true,
          marketId,
          deliveryId: job.deliveryId,
          assignedAt: job.assignedAt.toString(),
          runbook: 'stuck-courier.md',
        });
      }
      if (health.stuckJobs > health.oldestStuck.length) {
        logger.error({
          msg: 'fleet.courier-jobs-stuck-more',
          alert: true,
          marketId,
          total: health.stuckJobs,
          named: health.oldestStuck.length,
        });
      }
    },
  };
}

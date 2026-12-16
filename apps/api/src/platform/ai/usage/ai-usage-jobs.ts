import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobContext, JobDefinition } from '../../scheduler/job-registry';
import type { AiUsage } from './ai-usage';

export const AI_RESERVATION_SWEEPER_JOB = 'platform.ai-reservation-sweeper';
export const AI_USAGE_RETENTION_JOB = 'platform.ai-usage-retention';

/** A run stops this long before its `maxRunMs`, so it never outlives its slot. */
const RUN_MARGIN_MS = 5_000;
const SWEEPER_MAX_RUN_MS = 50_000;
const RETENTION_MAX_RUN_MS = 120_000;

/**
 * `platform.ai-reservation-sweeper`: every minute, per hosted Market, counts as spent the budget
 * reservations that expired unsettled. Safe to run twice and concurrently.
 */
export function aiReservationSweeperJob(usage: AiUsage): JobDefinition {
  const logger = new Logger('AiReservationSweeperJob');
  return {
    name: AI_RESERVATION_SWEEPER_JOB,
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: SWEEPER_MAX_RUN_MS,
    async run(context: JobContext): Promise<void> {
      const report = await usage.sweep(context.market, SWEEPER_MAX_RUN_MS - RUN_MARGIN_MS);
      if (report.released === 0 && !report.backlog) return;
      (report.backlog ? logger.warn.bind(logger) : logger.log.bind(logger))({
        msg: report.backlog ? `${AI_RESERVATION_SWEEPER_JOB}.backlog` : AI_RESERVATION_SWEEPER_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        released: report.released,
      });
    },
  };
}

/** `platform.ai-usage-retention`: every hour, calls older than 90 days and old counters. */
export function aiUsageRetentionJob(usage: AiUsage): JobDefinition {
  const logger = new Logger('AiUsageRetentionJob');
  return {
    name: AI_USAGE_RETENTION_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: RETENTION_MAX_RUN_MS,
    async run(context: JobContext): Promise<void> {
      const report = await usage.purge(context.market, RETENTION_MAX_RUN_MS - RUN_MARGIN_MS);
      if (report.calls + report.counters === 0 && !report.backlog) return;
      (report.backlog ? logger.warn.bind(logger) : logger.log.bind(logger))({
        msg: report.backlog ? `${AI_USAGE_RETENTION_JOB}.backlog` : AI_USAGE_RETENTION_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        calls: report.calls,
        counters: report.counters,
      });
    },
  };
}

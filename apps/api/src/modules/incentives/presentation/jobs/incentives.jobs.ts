import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { EvaluateAwards } from '../../application/use-cases/evaluate-awards.use-case';
import type { RefreshTiers } from '../../application/use-cases/refresh-tiers.use-case';

const logger = new Logger('incentives.jobs');

/**
 * Every minute, per Market: reads the pay of new deliveries and works out the awards campaigns
 * owe (shadow: recorded only; on: paid through payouts). Runs as the Market's system actor; logs
 * counts only.
 */
export function evaluateAwardsJob(evaluate: EvaluateAwards): JobDefinition {
  return {
    name: 'incentives.evaluate',
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 50_000,
    async run(context) {
      const result = await evaluate.execute(context, {});
      if (!result.ok) throw new Error(`incentives.evaluate refused: ${result.error.code}`);
      if (result.value.awards > 0 || result.value.payResolved > 0) {
        logger.log({
          msg: 'incentives.evaluated',
          marketId: context.market.marketId,
          ...result.value,
        });
      }
    },
  };
}

/** Hourly, per Market: couriers' tiers from completed deliveries, and the purge of old facts. */
export function refreshTiersJob(refresh: RefreshTiers): JobDefinition {
  return {
    name: 'incentives.tiers',
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 120_000,
    async run(context) {
      const result = await refresh.execute(context, {});
      if (!result.ok) throw new Error(`incentives.tiers refused: ${result.error.code}`);
      logger.log({
        msg: 'incentives.tiers-refreshed',
        marketId: context.market.marketId,
        ...result.value,
      });
    },
  };
}

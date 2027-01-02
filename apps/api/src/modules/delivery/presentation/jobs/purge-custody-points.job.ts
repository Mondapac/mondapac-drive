import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeCustodyPoints } from '../../application/use-cases/parcel-custody.use-case';

const logger = new Logger('delivery.purge-custody-points');

/**
 * Retention of the courier positions kept with parcel scans (package 93): every hour, per
 * Market, the points older than `scanning.pointRetentionDays` are cleared. Runs as the Market's
 * system actor; logs counts only.
 */
export function purgeCustodyPointsJob(purge: PurgeCustodyPoints): JobDefinition {
  return {
    name: 'delivery.purge-custody-points',
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context) {
      const result = await purge.execute(context, {});
      if (!result.ok)
        throw new Error(`delivery.purge-custody-points refused: ${result.error.code}`);
      if (result.value > 0) {
        logger.log({
          msg: 'delivery.custody-points-cleared',
          marketId: context.market.marketId,
          count: result.value,
        });
      }
    },
  };
}

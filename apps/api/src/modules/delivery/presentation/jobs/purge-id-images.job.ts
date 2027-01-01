import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeIdImages } from '../../application/use-cases/returns-verification.use-case';

const logger = new Logger('delivery.purge-id-images');

/**
 * Retention of ID photos taken at the door (package 102): every hour, per Market, the photos past
 * `verification.imageRetentionDays` are deleted. Runs as the Market's system actor; logs counts.
 */
export function purgeIdImagesJob(purge: PurgeIdImages): JobDefinition {
  return {
    name: 'delivery.purge-id-images',
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context) {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`delivery.purge-id-images refused: ${result.error.code}`);
      if (result.value > 0) {
        logger.log({
          msg: 'delivery.id-images-purged',
          marketId: context.market.marketId,
          count: result.value,
        });
      }
    },
  };
}

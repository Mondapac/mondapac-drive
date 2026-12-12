import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeFleetActivity } from '../../application/use-cases/track-activity.use-case';

const logger = new Logger('fleet.purge-activity');

/**
 * Daily, per Market: deletes delivery and offer activity older than 90 days, demand hours older
 * than 8 weeks and courier messages older than 30 days (personal data is not kept longer than the
 * figures and messages need). Runs as the Market's system actor; logs counts only.
 */
export function purgeActivityJob(purge: PurgeFleetActivity): JobDefinition {
  return {
    name: 'fleet.purge-activity',
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 300_000,
    async run(context) {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`fleet.purge-activity refused: ${result.error.code}`);
      logger.log({
        msg: 'fleet.activity-purged',
        marketId: context.market.marketId,
        ...result.value,
      });
    },
  };
}

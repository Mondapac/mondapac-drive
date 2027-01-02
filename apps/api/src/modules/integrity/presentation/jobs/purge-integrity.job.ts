import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeIntegrityData } from '../../application/use-cases/purge.use-case';

const logger = new Logger('integrity.purge-expired');

/**
 * Retention of integrity data (derived from live location and device data): every hour, per
 * Market, what is older than the Market's `integrity.retentionDays`. Logs counts only.
 */
export function purgeIntegrityJob(purge: PurgeIntegrityData): JobDefinition {
  return {
    name: 'integrity.purge-expired',
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 300_000,
    async run(context) {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`integrity.purge-expired refused: ${result.error.code}`);
      const { signals, observations, cases } = result.value;
      if (signals + observations + cases > 0) {
        logger.log({ msg: 'integrity.purged', marketId: context.market.marketId, ...result.value });
      }
    },
  };
}

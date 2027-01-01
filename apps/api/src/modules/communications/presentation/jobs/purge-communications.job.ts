import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeCommunications } from '../../application/use-cases/maintenance.use-case';

const logger = new Logger('communications.purge');

/**
 * Retention of chat and call records (personal data): every day, per Market, what is older than
 * `communications.transcriptRetentionDays`. Runs as the Market's system actor; logs counts only.
 */
export function purgeCommunicationsJob(purge: PurgeCommunications): JobDefinition {
  return {
    name: 'communications.purge',
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 300_000,
    async run(context) {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`communications.purge refused: ${result.error.code}`);
      logger.log({
        msg: 'communications.purged',
        marketId: context.market.marketId,
        ...result.value,
      });
    },
  };
}

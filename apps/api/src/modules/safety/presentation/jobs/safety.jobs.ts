import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SweepSafety } from '../../application/use-cases/system-safety.use-case';

const logger = new Logger('safety.sweep');

/**
 * Every minute, per Market: unanswered long-stop checks open to ops, missed check-ins and long
 * stops become alerts, the on-call mail goes out, old positions are deleted. An open real alert
 * is also logged as an error line marked `alert: true` (ids only), for the alert rules.
 */
export function sweepSafetyJob(sweep: SweepSafety): JobDefinition {
  return {
    name: 'safety.sweep',
    every: Temporal.Duration.from({ minutes: 1 }),
    async run(context) {
      const result = await sweep.execute(context, {});
      if (!result.ok) throw new Error(`safety.sweep refused: ${result.error.code}`);
      const { opened, missedCheckIns, longStops } = result.value;
      if (opened + missedCheckIns > 0) {
        logger.error({
          msg: 'safety.alerts-opened',
          alert: true,
          marketId: context.market.marketId,
          opened,
          missedCheckIns,
        });
      }
      if (longStops > 0) {
        logger.log({ msg: 'safety.long-stops', marketId: context.market.marketId, longStops });
      }
    },
  };
}

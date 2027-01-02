import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobContext, JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeStaleSignUps } from '../../application/use-cases/portal-onboarding.use-case';

export const PURGE_STALE_SIGN_UPS_JOB = 'identity.purge-stale-sign-ups';

/** Hourly, per hosted Market: deletes the merchant sign-ups nobody verified (package 106). */
export function purgeStaleSignUpsJob(purge: PurgeStaleSignUps): JobDefinition {
  const logger = new Logger('PurgeStaleSignUpsJob');
  return {
    name: PURGE_STALE_SIGN_UPS_JOB,
    every: Temporal.Duration.from({ hours: 1 }),
    async run(context: JobContext): Promise<void> {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`${PURGE_STALE_SIGN_UPS_JOB} refused: ${result.error.code}`);
      logger.log({
        msg: PURGE_STALE_SIGN_UPS_JOB,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...result.value,
      });
    },
  };
}

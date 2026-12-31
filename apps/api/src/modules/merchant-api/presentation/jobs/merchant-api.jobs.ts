import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeExpiredIdempotencyKeys } from '../../application/use-cases/api-access.use-case';

/** Deletes expired idempotency records, every 10 minutes per Market, as its system actor. */
export function idempotencyPurgeJob(purge: PurgeExpiredIdempotencyKeys): JobDefinition {
  return {
    name: 'merchant-api.idempotency-purge',
    every: Temporal.Duration.from({ minutes: 10 }),
    run: async (context) => {
      const result = await purge.execute(context, {});
      if (!result.ok)
        throw new Error(`merchant-api.idempotency-purge refused: ${result.error.code}`);
    },
  };
}

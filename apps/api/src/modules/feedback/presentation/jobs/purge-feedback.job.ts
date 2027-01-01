import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { PurgeFeedback } from '../../application/use-cases/admin.use-case';

/** Retention of instructions and feedback: once a day per Market, as its system actor. */
export function purgeFeedbackJob(purge: PurgeFeedback): JobDefinition {
  return {
    name: 'feedback.purge-expired',
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 300_000,
    run: async (context) => {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`feedback.purge-expired refused: ${result.error.code}`);
    },
  };
}

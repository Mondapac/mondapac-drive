import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SettleCutOffRoutes } from '../../application/use-cases/route-lifecycle.use-cases';

/**
 * Every minute, per Market: planned routes past their window's cut-off are released (with a
 * courier) or dissolved back to offering (handoff 65). A route is settled at most one interval
 * after its cut-off.
 */
export function settleCutOffRoutesJob(settle: SettleCutOffRoutes): JobDefinition {
  return {
    name: 'dispatch.settle-cut-off-routes',
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 30_000,
    run: async (context) => {
      const settled = await settle.execute(context, {});
      if (!settled.ok)
        throw new Error(`dispatch.settle-cut-off-routes refused: ${settled.error.code}`);
    },
  };
}

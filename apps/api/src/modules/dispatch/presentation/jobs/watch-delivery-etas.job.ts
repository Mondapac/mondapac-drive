import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { WatchDeliveryEtas } from '../../application/use-cases/rescue-watch.use-case';

/**
 * Every 30 seconds, per Market: the delay watch (handoff 96). The use case itself checks only
 * when the Market's `dispatch.etaWatch.intervalSeconds` has passed since its last check, so
 * the interval is a panel setting.
 */
export function watchDeliveryEtasJob(watch: WatchDeliveryEtas): JobDefinition {
  return {
    name: 'dispatch.watch-etas',
    every: Temporal.Duration.from({ seconds: 30 }),
    maxRunMs: 120_000,
    run: async (context) => {
      const checked = await watch.execute(context, {});
      if (!checked.ok) throw new Error(`dispatch.watch-etas refused: ${checked.error.code}`);
    },
  };
}

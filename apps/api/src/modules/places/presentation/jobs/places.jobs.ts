import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SweepArrivals } from '../../application/use-cases/arrival-sweep.use-case';
import type { PurgePlaceData } from '../../application/use-cases/purge.use-case';

/** Geofence arrival, every 10 s per Market, as the Market's system actor; off does nothing. */
export function arrivalSweepJob(sweep: SweepArrivals): JobDefinition {
  return {
    name: 'places.geofence-sweep',
    every: Temporal.Duration.from({ seconds: 10 }),
    run: async (context) => {
      const result = await sweep.execute(context, {});
      if (!result.ok) throw new Error(`places.geofence-sweep refused: ${result.error.code}`);
    },
  };
}

/** Retention of notes, pin samples and arrivals: once a day per Market. */
export function purgePlaceDataJob(purge: PurgePlaceData): JobDefinition {
  return {
    name: 'places.purge-expired',
    every: Temporal.Duration.from({ hours: 24 }),
    maxRunMs: 300_000,
    run: async (context) => {
      const result = await purge.execute(context, {});
      if (!result.ok) throw new Error(`places.purge-expired refused: ${result.error.code}`);
    },
  };
}

import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SnapshotForecast } from '../../application/use-cases/snapshot-forecast.use-case';

const logger = new Logger('forecasting.snapshot-forecast');

/**
 * Hourly, per Market: keeps tomorrow's forecast of each area as made today (once per slot), so
 * the forecast's accuracy (MAPE) can be measured once the day has passed. Nothing while the
 * forecast is off. Runs as the Market's system actor; logs counts only.
 */
export function snapshotForecastJob(snapshot: SnapshotForecast): JobDefinition {
  return {
    name: 'forecasting.snapshot-forecast',
    every: Temporal.Duration.from({ hours: 1 }),
    maxRunMs: 120_000,
    async run(context) {
      const result = await snapshot.execute(context, {});
      if (!result.ok)
        throw new Error(`forecasting.snapshot-forecast refused: ${result.error.code}`);
      if (result.value.kept > 0) {
        logger.log({
          msg: 'forecasting.forecast-kept',
          marketId: context.market.marketId,
          slots: result.value.kept,
        });
      }
    },
  };
}

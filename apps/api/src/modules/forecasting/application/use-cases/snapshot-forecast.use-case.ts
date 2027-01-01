import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { quartersPerSlot, QUARTER_MINUTES } from '../../domain/forecast';
import { ACCESS_DENIED, type ForecastingFailure } from '../failure';
import { forecastsOf, localToday, type ForecastingDependencies } from '../planner';
import type { ForecastSnapshot } from '../ports';

/**
 * Keeps tomorrow's forecast of every area as it stands today (the day-ahead forecast), once per
 * area, day and slot, so its accuracy can be measured once the day has passed. Nothing while the
 * forecast is off. Run by the hourly job as the Market's system actor; rule `system`.
 */
export class SnapshotForecast extends UseCase<
  Record<string, never>,
  { readonly kept: number },
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.snapshot-forecast',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly kept: number }, ForecastingFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const config = this.deps.settings.get(market.marketId);
    if (config.settings.state === 'off' || config.serviceAreaCodes.length === 0) {
      return ok({ kept: 0 });
    }
    const now = this.deps.clock.now();
    const today = localToday(now, config.timeZone);
    const settings = { ...config.settings, horizonDays: Math.max(2, config.settings.horizonDays) };
    const forecasts = await forecastsOf(
      this.deps,
      context,
      config.serviceAreaCodes,
      today,
      settings,
    );
    const quarters = quartersPerSlot(settings.slotMinutes);
    const rows: ForecastSnapshot[] = [...forecasts].flatMap(([area, forecast]) => {
      const tomorrow = forecast.days[1];
      if (tomorrow === undefined) return [];
      return tomorrow.slots.map((slot) => ({
        serviceAreaCode: area,
        date: tomorrow.date,
        startQuarter: slot.startMinute / QUARTER_MINUTES,
        quarters,
        expected: slot.expected,
        method: forecast.method,
        madeAt: now,
      }));
    });
    const kept = await this.deps.unitOfWork.run(market, async () =>
      ok(await this.deps.snapshots.insertMissing(market, rows)),
    );
    if (!kept.ok) return kept;
    return ok({ kept: kept.value });
  }
}

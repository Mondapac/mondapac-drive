import {
  ok,
  Temporal,
  type CallContext,
  type Clock,
  type IdGenerator,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  forecastArea,
  historyStart,
  planDay,
  type AreaForecast,
  type CoverSpan,
  type DayPlan,
  type ForecastMethod,
  type ForecastSettings,
} from '../domain/forecast';
import type { OpenShiftState } from '../domain/open-shift';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type {
  CourierTierStore,
  DemandStore,
  FleetCoverage,
  ForecastingConfiguration,
  ForecastingSettingsProvider,
  OpenShiftRepository,
  SnapshotStore,
} from './ports';

/** What forecasting's use cases work with (handoff 100). */
export interface ForecastingDependencies {
  readonly demand: DemandStore;
  readonly snapshots: SnapshotStore;
  readonly openShifts: OpenShiftRepository;
  readonly settings: ForecastingSettingsProvider;
  readonly fleet: FleetCoverage;
  /** Couriers' tiers from incentives (handoff 98), for earlier open-shift booking. */
  readonly tiers: CourierTierStore;
  readonly unitOfWork: UnitOfWork;
  /** Tells gig couriers of a new open shift (notifications pushes it, handoff 98). */
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The Market's local today. */
export const localToday = (now: Temporal.Instant, timeZone: string): Temporal.PlainDate =>
  now.toZonedDateTimeISO(timeZone).toPlainDate();

/** One area's forecast against its booked couriers, day by day. */
export interface AreaPlan {
  readonly serviceAreaCode: string;
  readonly method: ForecastMethod;
  readonly weeksOfData: number;
  readonly days: readonly DayPlan[];
}

export interface MarketPlan {
  readonly config: ForecastingConfiguration;
  readonly today: Temporal.PlainDate;
  readonly areas: readonly AreaPlan[];
  /** The open shifts of the horizon (cancelled ones too), by date and start. */
  readonly openShifts: readonly OpenShiftState[];
}

/** The forecasts of the areas, from the history before `today` (one read-only unit). */
export async function forecastsOf(
  deps: ForecastingDependencies,
  context: CallContext,
  areas: readonly string[],
  today: Temporal.PlainDate,
  settings: ForecastSettings,
): Promise<ReadonlyMap<string, AreaForecast>> {
  const { market } = context;
  const from = historyStart(today, settings).toString();
  const to = today.subtract({ days: 1 }).toString();
  const only = areas.length === 1 ? areas[0] : undefined;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        counts: await deps.demand.counts(market, from, to, only),
        firsts: await deps.demand.firstDates(market),
      }),
    { readOnly: true },
  );
  if (!read.ok) return new Map();
  const { counts, firsts } = read.value;
  return new Map(
    areas.map((area) => {
      const first = firsts.get(area);
      return [
        area,
        forecastArea({
          today,
          firstDemandDate: first === undefined ? null : Temporal.PlainDate.from(first),
          history: counts.filter((row) => row.serviceAreaCode === area),
          settings,
        }),
      ];
    }),
  );
}

/**
 * The plan of the horizon: each area's forecast, the couriers suggested, those booked (planned
 * shifts of employed couriers and open shifts taken) and the gaps.
 */
export async function marketPlan(
  deps: ForecastingDependencies,
  context: CallContext,
  areas: readonly string[],
): Promise<MarketPlan> {
  const config = deps.settings.get(context.market.marketId);
  const { settings, timeZone } = config;
  const now = deps.clock.now().toZonedDateTimeISO(timeZone);
  const today = now.toPlainDate();
  // Today's gaps start from the next minute on: a shift that has started cannot be opened.
  const nowMinute = now.hour * 60 + now.minute + 1;
  const last = today.add({ days: settings.horizonDays - 1 });
  const only = areas.length === 1 ? areas[0] : undefined;
  const [forecasts, planned, shifts] = await Promise.all([
    forecastsOf(deps, context, areas, today, settings),
    deps.fleet.plannedSpans(context, today, last),
    deps.unitOfWork
      .run(
        context.market,
        async () =>
          ok(
            await deps.openShifts.between(context.market, today.toString(), last.toString(), only),
          ),
        { readOnly: true },
      )
      .then((read) => (read.ok ? read.value : [])),
  ]);
  const plans = areas.map((area): AreaPlan => {
    const forecast = forecasts.get(area);
    const spans: CoverSpan[] = [
      ...planned
        .filter((span) => span.serviceAreaCode === area)
        .map((span) => ({ ...span, couriers: 1 })),
      ...shifts
        .filter((shift) => shift.serviceAreaCode === area && shift.status === 'open')
        .map((shift) => ({
          date: shift.date,
          startMinute: shift.startMinute,
          minutes: shift.minutes,
          couriers: shift.claims.length,
        })),
    ];
    return {
      serviceAreaCode: area,
      method: forecast?.method ?? 'none',
      weeksOfData: forecast?.weeksOfData ?? 0,
      days: (forecast?.days ?? []).map((day) =>
        planDay(day, spans, settings, day.date === today.toString() ? nowMinute : 0),
      ),
    };
  });
  return { config, today, areas: plans, openShifts: shifts };
}

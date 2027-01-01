import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { FORECAST_VIEW } from '../../contracts/permissions';
import { accuracyByDay, type Accuracy, type ForecastPair } from '../../domain/accuracy';
import type { DayPlan, ForecastMethod, ForecastState, SlotPlan } from '../../domain/forecast';
import type { OpenShiftState } from '../../domain/open-shift';
import { ACCESS_DENIED, AREA_UNKNOWN, type ForecastingFailure } from '../failure';
import { localToday, marketPlan, type ForecastingDependencies } from '../planner';

// The panel's forecast page (handoff 100): per service area and 30-minute slot (the setting) the
// bookings expected for the horizon, the couriers suggested, those booked and the gaps, with the
// open shifts; and how well past forecasts did (MAPE). Rule `permissions
// [forecasting.forecast.view]`, admins only. Counts only: no courier or recipient is named.

type Outcome<T> = Promise<Result<T, ForecastingFailure>>;

const isAdmin = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

const round1 = (value: number): number => Math.round(value * 10) / 10;

export interface ViewForecastInput {
  /** One service area; absent: the whole Market (areas added up). */
  readonly serviceAreaCode?: string;
}

export interface OpenShiftView {
  readonly id: string;
  readonly serviceAreaCode: string;
  readonly date: string;
  readonly startMinute: number;
  readonly minutes: number;
  readonly wanted: number;
  readonly taken: number;
  readonly status: OpenShiftState['status'];
}

export interface ForecastView {
  readonly state: ForecastState;
  readonly timeZone: string;
  readonly today: string;
  readonly slotMinutes: number;
  readonly horizonDays: number;
  readonly deliveriesPerCourierHour: number;
  readonly openShiftMinMinutes: number;
  readonly serviceAreaCodes: readonly string[];
  /** The area shown, or null for the whole Market. */
  readonly serviceAreaCode: string | null;
  readonly areas: readonly {
    readonly serviceAreaCode: string;
    readonly method: ForecastMethod;
    readonly weeksOfData: number;
  }[];
  readonly days: readonly DayPlan[];
  readonly openShifts: readonly OpenShiftView[];
}

export const openShiftView = (shift: OpenShiftState): OpenShiftView => ({
  id: shift.id,
  serviceAreaCode: shift.serviceAreaCode,
  date: shift.date,
  startMinute: shift.startMinute,
  minutes: shift.minutes,
  wanted: shift.wanted,
  taken: shift.claims.length,
  status: shift.status,
});

/** The areas' day plans added up slot by slot (gap runs are per area, so none). */
function addedUp(plans: readonly (readonly DayPlan[])[]): DayPlan[] {
  const first = plans[0] ?? [];
  return first.map((day, index) => ({
    date: day.date,
    event: day.event,
    gaps: [],
    slots: day.slots.map((slot, slotIndex): SlotPlan => {
      const same = plans.map((days) => days[index]?.slots[slotIndex]);
      const sum = (pick: (value: SlotPlan) => number) =>
        same.reduce((total, value) => total + (value === undefined ? 0 : pick(value)), 0);
      return {
        startMinute: slot.startMinute,
        expected: round1(sum((value) => value.expected)),
        suggested: sum((value) => value.suggested),
        booked: sum((value) => value.booked),
        gap: sum((value) => value.gap),
      };
    }),
  }));
}

/** Which areas a query names: one known area, or all. */
function areasOf(
  codes: readonly string[],
  serviceAreaCode: string | undefined,
): readonly string[] | undefined {
  if (serviceAreaCode === undefined) return codes;
  return codes.includes(serviceAreaCode) ? [serviceAreaCode] : undefined;
}

/** The forecast of the horizon. Rule `permissions [forecasting.forecast.view]`, admins only. */
export class ViewForecast extends UseCase<ViewForecastInput, ForecastView, ForecastingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.view-forecast',
    rule: { kind: 'permissions', allOf: [FORECAST_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ViewForecastInput): Outcome<ForecastView> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const config = this.deps.settings.get(context.market.marketId);
    const areas = areasOf(config.serviceAreaCodes, input.serviceAreaCode);
    if (areas === undefined) return err(AREA_UNKNOWN);
    const { settings, timeZone } = config;
    const base = {
      state: settings.state,
      timeZone,
      today: localToday(this.deps.clock.now(), timeZone).toString(),
      slotMinutes: settings.slotMinutes,
      horizonDays: settings.horizonDays,
      deliveriesPerCourierHour: settings.deliveriesPerCourierHour,
      openShiftMinMinutes: settings.openShifts.minMinutes,
      serviceAreaCodes: config.serviceAreaCodes,
      serviceAreaCode: input.serviceAreaCode ?? null,
    };
    if (settings.state === 'off') return ok({ ...base, areas: [], days: [], openShifts: [] });
    const plan = await marketPlan(this.deps, context, areas);
    const days =
      plan.areas.length === 1
        ? (plan.areas[0]?.days ?? [])
        : addedUp(plan.areas.map((area) => area.days));
    return ok({
      ...base,
      today: plan.today.toString(),
      areas: plan.areas.map((area) => ({
        serviceAreaCode: area.serviceAreaCode,
        method: area.method,
        weeksOfData: area.weeksOfData,
      })),
      days,
      openShifts: plan.openShifts.map(openShiftView),
    });
  }
}

export interface ForecastAccuracyView {
  readonly state: ForecastState;
  readonly from: string;
  readonly to: string;
  readonly serviceAreaCode: string | null;
  readonly total: Accuracy;
  readonly days: readonly ({ readonly date: string } & Accuracy)[];
}

/**
 * How well the day-ahead forecasts of the last `accuracyDays` days (to yesterday) matched the
 * bookings: MAPE, WAPE and bias, in total and per day. Rule `permissions
 * [forecasting.forecast.view]`, admins only.
 */
export class ViewForecastAccuracy extends UseCase<
  ViewForecastInput,
  ForecastAccuracyView,
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.view-forecast-accuracy',
    rule: { kind: 'permissions', allOf: [FORECAST_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewForecastInput,
  ): Outcome<ForecastAccuracyView> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const config = this.deps.settings.get(market.marketId);
    if (areasOf(config.serviceAreaCodes, input.serviceAreaCode) === undefined) {
      return err(AREA_UNKNOWN);
    }
    const today = localToday(this.deps.clock.now(), config.timeZone);
    const from = today.subtract({ days: config.settings.accuracyDays }).toString();
    const to = today.subtract({ days: 1 }).toString();
    const area = input.serviceAreaCode;
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          kept: await this.deps.snapshots.between(market, from, to, area),
          counts: await this.deps.demand.counts(market, from, to, area),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const counted = new Map<string, number>();
    for (const row of read.value.counts) {
      const key = `${row.serviceAreaCode}|${row.date}|${row.quarter}`;
      counted.set(key, (counted.get(key) ?? 0) + row.count);
    }
    const pairs: ForecastPair[] = read.value.kept.map((slot) => {
      let actual = 0;
      for (
        let quarter = slot.startQuarter;
        quarter < slot.startQuarter + slot.quarters;
        quarter += 1
      ) {
        actual += counted.get(`${slot.serviceAreaCode}|${slot.date}|${quarter}`) ?? 0;
      }
      return { date: slot.date, expected: slot.expected, actual };
    });
    const { total, days } = accuracyByDay(pairs);
    return ok({
      state: config.settings.state,
      from,
      to,
      serviceAreaCode: area ?? null,
      total,
      days,
    });
  }
}

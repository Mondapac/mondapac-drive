import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { ForecastState } from '../../domain/forecast';
import { marketPlan, type ForecastingDependencies } from '../planner';

/** One slot of one area as incentives read it (handoff 98's demand map). */
export interface DemandSlot {
  readonly serviceAreaCode: string;
  readonly date: string;
  /** Minutes after local midnight. */
  readonly startMinute: number;
  readonly minutes: number;
  readonly expected: number;
  readonly suggested: number;
  readonly booked: number;
  readonly gap: number;
}

export interface DemandOutlook {
  readonly state: ForecastState;
  readonly timeZone: string;
  readonly slots: readonly DemandSlot[];
}

/**
 * The forecast's answer to other modules (handoff 100 for 98's demand map): the expected
 * bookings, suggested and booked couriers and the gap of every area and slot of the horizon.
 * Read only, called in this process by the calling module's use case (that use case is the
 * gate); no route reaches it. Nothing while the forecast is off or in shadow, so nothing acts on
 * couriers until an admin turns it on.
 */
export class DemandForecastReader {
  constructor(private readonly deps: ForecastingDependencies) {}

  async outlook(context: CallContext): Promise<DemandOutlook> {
    const config = this.deps.settings.get(context.market.marketId);
    const { state, slotMinutes } = config.settings;
    if (state !== 'on') return { state, timeZone: config.timeZone, slots: [] };
    const plan = await marketPlan(this.deps, context, config.serviceAreaCodes);
    return {
      state,
      timeZone: config.timeZone,
      slots: plan.areas.flatMap((area) =>
        area.days.flatMap((day) =>
          day.slots.map((slot) => ({
            serviceAreaCode: area.serviceAreaCode,
            date: day.date,
            startMinute: slot.startMinute,
            minutes: slotMinutes,
            expected: slot.expected,
            suggested: slot.suggested,
            booked: slot.booked,
            gap: slot.gap,
          })),
        ),
      ),
    };
  }
}

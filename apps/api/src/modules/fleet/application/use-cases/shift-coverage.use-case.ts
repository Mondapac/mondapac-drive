import { Inject, Injectable } from '@nestjs/common';
import { ok, Temporal, type CallContext } from '@mondapac-drive/shared-kernel';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CourierState } from '../../domain/courier';
import { mondayOf } from '../../domain/shift-plan';
import {
  COURIER_REPOSITORY,
  SHIFT_PLAN_REPOSITORY,
  type CourierRepository,
  type ShiftPlanRepository,
} from '../ports';

/** The most days one {@link ShiftCoverage.plannedSpans} call reads. */
export const MAX_COVERAGE_DAYS = 28;

/** One planned shift of an employed courier, as forecasting counts it: area and times only. */
export interface PlannedSpan {
  readonly serviceAreaCode: string;
  /** The Market's local day. */
  readonly date: string;
  /** Minutes after local midnight. */
  readonly startMinute: number;
  readonly minutes: number;
}

/**
 * Fleet's answers to forecasting (handoff 100): the planned shifts of employed couriers over a
 * few local days (times and areas only, no courier named), and whether a courier may take an
 * open shift (an active contractor). Read only, called in this process by forecasting's use
 * cases (the calling use case is the gate); no route reaches it. A failed read answers nothing
 * planned, and a courier who cannot be read is not eligible.
 */
@Injectable()
export class ShiftCoverage {
  constructor(
    @Inject(SHIFT_PLAN_REPOSITORY) private readonly plans: ShiftPlanRepository,
    @Inject(COURIER_REPOSITORY) private readonly couriers: CourierRepository,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
  ) {}

  /** The shifts planned on the local days `from` to `to` (both included, at most 28 days). */
  async plannedSpans(
    context: CallContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<readonly PlannedSpan[]> {
    if (Temporal.PlainDate.compare(from, to) > 0) return [];
    const last =
      Temporal.PlainDate.compare(to, from.add({ days: MAX_COVERAGE_DAYS - 1 })) > 0
        ? from.add({ days: MAX_COVERAGE_DAYS - 1 })
        : to;
    const weeks: string[] = [];
    for (let week = mondayOf(from); Temporal.PlainDate.compare(week, last) <= 0;) {
      weeks.push(week.toString());
      week = week.add({ weeks: 1 });
    }
    const first = from.toString();
    const end = last.toString();
    const read = await this.unitOfWork.run(
      context.market,
      async () => {
        const shifts = (
          await Promise.all(weeks.map((week) => this.plans.shiftsOfWeek(context.market, week)))
        ).flat();
        return ok(
          shifts
            .filter((shift) => shift.date >= first && shift.date <= end)
            .map((shift) => ({
              serviceAreaCode: shift.serviceAreaCode,
              date: shift.date,
              startMinute: shift.startMinute,
              minutes: shift.minutes,
            })),
        );
      },
      { readOnly: true },
    );
    return read.ok ? read.value : [];
  }

  /** Whether the account is an active contractor of the Market (may take an open shift). */
  async mayTakeOpenShift(context: CallContext, accountId: string): Promise<boolean> {
    const read = await this.unitOfWork.run(
      context.market,
      async () => ok(await this.couriers.findByActorId(context.market, accountId)),
      { readOnly: true },
    );
    if (!read.ok || read.value === undefined) return false;
    const courier = read.value;
    return (
      courier.actorId === accountId &&
      courier.status === 'active' &&
      courier.employmentType === 'contractor'
    );
  }

  /**
   * The identity account ids of the active contractors of a service area, at most `limit`: who
   * is told of a new open shift there (handoff 98 follow-up of 100). Ids only.
   */
  async openShiftCandidates(
    context: CallContext,
    serviceAreaCode: string,
    limit: number,
  ): Promise<readonly string[]> {
    const read = await this.unitOfWork.run(
      context.market,
      async () => {
        const found: string[] = [];
        let after: CourierState['id'] | undefined;
        for (let page = 0; page < 20 && found.length < limit; page += 1) {
          const couriers = await this.couriers.list(context.market, {
            status: 'active',
            serviceArea: serviceAreaCode,
            ...(after === undefined ? {} : { after }),
            limit: 200,
          });
          for (const courier of couriers) {
            if (courier.employmentType === 'contractor' && found.length < limit) {
              found.push(courier.actorId);
            }
          }
          if (couriers.length < 200) break;
          after = couriers[couriers.length - 1]?.id;
        }
        return ok(found);
      },
      { readOnly: true },
    );
    return read.ok ? read.value : [];
  }
}

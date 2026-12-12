import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COURIER_VIEW, PROFILE_MANAGE, SHIFT_PLAN_MANAGE } from '../../contracts/permissions';
import {
  plannedShiftRemoved,
  plannedShiftSet,
  shiftPlanCopied,
  shiftPlanPublished,
} from '../../domain/audit-actions';
import type { CourierState } from '../../domain/courier-state';
import {
  checkRemovable,
  copyWeek,
  coverageOf,
  dayStartInstant,
  isPlannable,
  isWeekPast,
  localDemand,
  localToday,
  mondayOf,
  parseClock,
  parseDate,
  parseWeek,
  planShift,
  publishedShiftOf,
  shiftStartInstant,
  weekDays,
  DEMAND_WEEKS,
  type DayCoverage,
  type PlannedShiftState,
  type PublishedShift,
} from '../../domain/shift-plan';
import { courierAccountOf, isOperator } from '../access';
import { courierNotFound, forbidden, refusingBrokenRules, type FleetFailure } from '../failure';
import type { PlanningDependencies } from '../planning-dependencies';

// The shift plans of employed couriers (handoff 66). Reads need `fleet.courier.view`, changes
// `fleet.shift-plan.manage`; both for admins only. Every rule is in `domain/shift-plan.ts`, so
// calling a use case directly cannot get past it. Dates are the Market's local days.

type Outcome<T> = Promise<Result<T, FleetFailure>>;

const pastWeek = (): FleetFailure => ({
  code: 'fleet.shift-plan.past',
  message: 'A week that has ended cannot be changed any more',
});
const shiftNotFound = (): FleetFailure => ({
  code: 'fleet.shift-plan.shift-not-found',
  message: 'No such planned shift',
});

export interface PlannedShiftView extends PlannedShiftState {
  readonly accountId: string;
}

export interface ShiftPlanWeekView {
  readonly week: string;
  readonly timeZone: string;
  readonly days: readonly string[];
  readonly publishedAt: string | null;
  readonly changedSincePublish: boolean;
  readonly past: boolean;
  readonly shifts: readonly PlannedShiftView[];
  readonly couriers: readonly CourierState[];
  readonly coverage: readonly DayCoverage[];
}

export interface ViewShiftPlanInput {
  /** A Monday; absent: this week's. */
  readonly week?: string;
  readonly serviceArea?: string;
}

/**
 * One week of the plan: the shifts, the active employed couriers with their vehicles, whether it
 * is published and changed since, and per day and hour the couriers planned against the bookings
 * expected (the mean of the same weekday and hour over the 4 weeks before the week).
 * Rule `permissions [fleet.courier.view]`, admins only.
 */
export class ViewShiftPlanWeek extends UseCase<
  ViewShiftPlanInput,
  ShiftPlanWeekView,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.view-shift-plan-week',
    rule: { kind: 'permissions', allOf: [COURIER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ViewShiftPlanInput,
  ): Outcome<ShiftPlanWeekView> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, rules, plans, reads, unitOfWork, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(
      market,
      () =>
        refusingBrokenRules(async () => {
          const today = localToday(clock.now(), timeZone);
          const week = input.week === undefined ? mondayOf(today) : parseWeek(input.week);
          const days = weekDays(week);
          const [employees, stored, states, demand] = await Promise.all([
            couriers.findActiveEmployees(market, input.serviceArea),
            plans.shiftsOfWeek(market, week.toString(), input.serviceArea),
            plans.weeks(market, [week.toString()]),
            reads.demandHours(
              market,
              dayStartInstant(week.subtract({ weeks: DEMAND_WEEKS }), timeZone),
              dayStartInstant(week, timeZone),
            ),
          ]);
          const accounts = new Map(
            employees.map((courier) => [courier.id as string, courier.actorId]),
          );
          // Only active employed couriers are planned: a shift of one who is suspended or
          // offboarded since is neither shown nor counted.
          const shifts = stored.flatMap((shift) => {
            const accountId = accounts.get(shift.courierId);
            return accountId === undefined ? [] : [{ ...shift, accountId }];
          });
          const state = states[0];
          return ok({
            week: week.toString(),
            timeZone,
            days: days.map((day) => day.toString()),
            publishedAt: state?.publishedAt?.toString() ?? null,
            changedSincePublish: state === undefined || state.dirty,
            past: isWeekPast(week, today),
            shifts,
            couriers: employees,
            coverage: coverageOf(days, shifts, localDemand(demand, timeZone)),
          });
        }),
      { readOnly: true },
    );
  }
}

export interface SetPlannedShiftInput {
  readonly courierId: Id<'Courier'>;
  readonly date: string;
  /** `HH:MM`. */
  readonly start: string;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId?: Id<'Vehicle'> | null;
}

/**
 * Sets a courier's shift of one day: creates it or replaces the day's shift. Audited.
 * Rule `permissions [fleet.shift-plan.manage]`, admins only.
 */
export class SetPlannedShift extends UseCase<SetPlannedShiftInput, PlannedShiftView, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.set-planned-shift',
    rule: { kind: 'permissions', allOf: [SHIFT_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetPlannedShiftInput,
  ): Outcome<PlannedShiftView> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, rules, plans, unitOfWork, audit, ids, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const now = clock.now();
        const date = parseDate(input.date);
        const startMinute = parseClock(input.start);
        const courier = await couriers.findById(market, input.courierId);
        if (courier === undefined) return err(courierNotFound());
        const existing = await plans.findShiftOf(market, courier.id, date.toString());
        const shift = planShift(
          courier,
          {
            date: date.toString(),
            startMinute,
            minutes: input.minutes,
            serviceAreaCode: input.serviceAreaCode,
            vehicleId: input.vehicleId ?? null,
          },
          {
            today: localToday(now, timeZone),
            hasServiceArea: (code) => rules.hasServiceArea(market.marketId, code),
          },
          { next: () => ids.next<'PlannedShift'>() },
          existing,
        );
        await plans.saveShift(market, shift, existing?.version);
        await plans.markChanged(market, mondayOf(date).toString(), now);
        await audit.record(
          context,
          plannedShiftSet.entry(shift.id, {
            after: {
              courierId: courier.id,
              startsAt: shiftStartInstant(shift, timeZone),
              minutes: shift.minutes,
            },
          }),
        );
        return ok({ ...shift, accountId: courier.actorId });
      }),
    );
  }
}

export interface RemovePlannedShiftInput {
  readonly shiftId: Id<'PlannedShift'>;
}

/** Removes a planned shift of a day that is not past. Audited. Rule `[fleet.shift-plan.manage]`. */
export class RemovePlannedShift extends UseCase<RemovePlannedShiftInput, null, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.remove-planned-shift',
    rule: { kind: 'permissions', allOf: [SHIFT_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: RemovePlannedShiftInput): Outcome<null> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { rules, plans, unitOfWork, audit, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const now = clock.now();
        const shift = await plans.findShift(market, input.shiftId);
        if (shift === undefined) return err(shiftNotFound());
        checkRemovable(shift, localToday(now, timeZone));
        if (!(await plans.deleteShift(market, shift.id))) return err(shiftNotFound());
        await plans.markChanged(market, mondayOf(parseDate(shift.date)).toString(), now);
        await audit.record(
          context,
          plannedShiftRemoved.entry(shift.id, {
            before: { courierId: shift.courierId, startsAt: shiftStartInstant(shift, timeZone) },
          }),
        );
        return ok(null);
      }),
    );
  }
}

export interface CopyWeekInput {
  readonly from: string;
  readonly to: string;
}

export interface CopyWeekOutcome {
  readonly copied: number;
  readonly skipped: number;
}

/**
 * Copies a week's shifts into another week for courier-days still empty there (see
 * `copyWeek`). Audited. Rule `permissions [fleet.shift-plan.manage]`, admins only.
 */
export class CopyShiftPlanWeek extends UseCase<CopyWeekInput, CopyWeekOutcome, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.copy-shift-plan-week',
    rule: { kind: 'permissions', allOf: [SHIFT_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CopyWeekInput): Outcome<CopyWeekOutcome> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, rules, plans, unitOfWork, audit, ids, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const now = clock.now();
        const from = parseWeek(input.from);
        const to = parseWeek(input.to);
        const today = localToday(now, timeZone);
        if (isWeekPast(to, today)) return err(pastWeek());
        const [source, target, employees] = await Promise.all([
          plans.shiftsOfWeek(market, from.toString()),
          plans.shiftsOfWeek(market, to.toString()),
          couriers.findActiveEmployees(market),
        ]);
        const copy = copyWeek(
          source,
          from,
          to,
          new Map(employees.map((courier) => [courier.id as string, courier])),
          new Set(target.map((shift) => `${shift.courierId}|${shift.date}`)),
          { today, hasServiceArea: (code) => rules.hasServiceArea(market.marketId, code) },
          { next: () => ids.next<'PlannedShift'>() },
        );
        const copied = await plans.insertMissing(market, copy.shifts);
        if (copied > 0) await plans.markChanged(market, to.toString(), now);
        const skipped = source.length - copied;
        await audit.record(
          context,
          shiftPlanCopied.entry(ids.next<'ShiftPlanAction'>(), {
            after: {
              fromWeek: dayStartInstant(from, timeZone),
              toWeek: dayStartInstant(to, timeZone),
              copied,
              skipped,
            },
          }),
        );
        return ok({ copied, skipped });
      }),
    );
  }
}

export interface PublishWeekInput {
  readonly week: string;
}

export interface PublishWeekOutcome {
  readonly week: string;
  readonly publishedAt: string;
  readonly couriers: number;
}

/**
 * Publishes a week: its shifts as they are now (of active employed couriers) become what
 * couriers see. Audited. Rule `permissions [fleet.shift-plan.manage]`, admins only.
 */
export class PublishShiftPlanWeek extends UseCase<
  PublishWeekInput,
  PublishWeekOutcome,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.publish-shift-plan-week',
    rule: { kind: 'permissions', allOf: [SHIFT_PLAN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublishWeekInput,
  ): Outcome<PublishWeekOutcome> {
    if (!isOperator(context)) return err(forbidden());
    const { market } = context;
    const { couriers, rules, plans, unitOfWork, audit, ids, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const now = clock.now();
        const week = parseWeek(input.week);
        if (isWeekPast(week, localToday(now, timeZone))) return err(pastWeek());
        const [stored, employees] = await Promise.all([
          plans.shiftsOfWeek(market, week.toString()),
          couriers.findActiveEmployees(market),
        ]);
        const active = new Set(
          employees.filter(isPlannable).map((courier) => courier.id as string),
        );
        const snapshot: PublishedShift[] = stored
          .filter((shift) => active.has(shift.courierId))
          .map(publishedShiftOf);
        await plans.publish(market, week.toString(), snapshot, now);
        const people = new Set(snapshot.map((shift) => shift.courierId)).size;
        await audit.record(
          context,
          shiftPlanPublished.entry(ids.next<'ShiftPlanAction'>(), {
            after: {
              week: dayStartInstant(week, timeZone),
              shifts: snapshot.length,
              couriers: people,
            },
          }),
        );
        return ok({ week: week.toString(), publishedAt: now.toString(), couriers: people });
      }),
    );
  }
}

export interface OwnShiftPlanView {
  readonly timeZone: string;
  readonly weeks: readonly {
    readonly week: string;
    readonly publishedAt: string | null;
    readonly shifts: readonly {
      readonly date: string;
      readonly start: string;
      readonly minutes: number;
      readonly serviceAreaCode: string;
      readonly vehicleId: string | null;
    }[];
  }[];
}

/**
 * The courier's own plan: this week and next as last published. Contractors get two empty weeks.
 * Rule `permissions [fleet.profile.manage]`, couriers only; the courier is the session's account.
 */
export class ViewOwnShiftPlan extends UseCase<
  Record<string, never>,
  OwnShiftPlanView,
  FleetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.view-own-shift-plan',
    rule: { kind: 'permissions', allOf: [PROFILE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlanningDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<OwnShiftPlanView> {
    const account = courierAccountOf(context);
    if (account === undefined) return err(forbidden());
    const { market } = context;
    const { couriers, rules, plans, unitOfWork, clock } = this.deps;
    const timeZone = rules.timeZone(market.marketId);
    return unitOfWork.run(
      market,
      async () => {
        const courier = await couriers.findByActorId(market, account);
        if (courier === undefined || courier.actorId !== account) return err(courierNotFound());
        const thisWeek = mondayOf(localToday(clock.now(), timeZone));
        const weeks = [thisWeek, thisWeek.add({ weeks: 1 })].map((week) => week.toString());
        const states =
          courier.employmentType === 'employee' ? await plans.weeks(market, weeks) : [];
        return ok({
          timeZone,
          weeks: weeks.map((week) => {
            const state = states.find((candidate) => candidate.week === week);
            return {
              week,
              publishedAt: state?.publishedAt?.toString() ?? null,
              shifts: (state?.snapshot ?? [])
                .filter((shift) => shift.courierId === courier.id)
                .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
                .map((shift) => ({
                  date: shift.date,
                  start: shift.start,
                  minutes: shift.minutes,
                  serviceAreaCode: shift.serviceAreaCode,
                  vehicleId: shift.vehicleId,
                })),
            };
          }),
        });
      },
      { readOnly: true },
    );
  }
}

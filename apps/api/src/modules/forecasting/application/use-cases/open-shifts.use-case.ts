import {
  err,
  ok,
  type CallContext,
  type Id,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { OPEN_SHIFT_CLAIM, OPEN_SHIFT_MANAGE } from '../../contracts/permissions';
import {
  openShiftCancelled,
  openShiftClaimed,
  openShiftCreated,
  openShiftReleased,
} from '../../domain/audit-actions';
import { openShiftOffered } from '../../domain/events';
import {
  cancelOpenShift,
  claimOpenShift,
  createOpenShift,
  notStarted,
  opensFor,
  releaseOpenShift,
  startOf,
  type OpenShiftState,
} from '../../domain/open-shift';
import {
  ACCESS_DENIED,
  AREA_UNKNOWN,
  FORECAST_OFF,
  FORECAST_SHADOW,
  OPEN_SHIFT_NOT_FOUND,
  refusingBrokenRules,
  type ForecastingFailure,
} from '../failure';
import { localToday, type ForecastingDependencies } from '../planner';
import { openShiftView, type OpenShiftView } from './view-forecast.use-case';

// Open shifts (handoff 100). Dispatchers open one from a gap of the forecast and may cancel it
// (`forecasting.open-shift.manage`, audited); gig couriers see the open ones, take one and let
// it go again (`forecasting.open-shift.claim`, audited). Only while the forecast is on: in
// shadow the panel shows the gaps but nothing reaches a courier. Letting a shift go, or not
// turning up, is never penalised (Fair Work, handoff 89 rule 5).

type Outcome<T> = Promise<Result<T, ForecastingFailure>>;

/** The most gig couriers told of one new open shift. */
export const MAX_OFFER_PUSHES = 500;

const adminOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor.accountId
    : undefined;

const courierOf = (context: CallContext): string | undefined =>
  context.actor.kind === 'authenticated' && context.actor.population === 'courier'
    ? context.actor.accountId
    : undefined;

/** Refuses unless the forecast is on. */
function whenOn(state: string): ForecastingFailure | undefined {
  if (state === 'off') return FORECAST_OFF;
  if (state === 'shadow') return FORECAST_SHADOW;
  return undefined;
}

export interface CreateOpenShiftInput {
  readonly serviceAreaCode: string;
  readonly date: string;
  /** `HH:MM`, a quarter hour. */
  readonly start: string;
  readonly minutes: number;
  readonly wanted: number;
}

/** A dispatcher opens a shift for gig couriers. Rule `permissions [forecasting.open-shift.manage]`. */
export class CreateOpenShift extends UseCase<
  CreateOpenShiftInput,
  OpenShiftView,
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.create-open-shift',
    rule: { kind: 'permissions', allOf: [OPEN_SHIFT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CreateOpenShiftInput,
  ): Outcome<OpenShiftView> {
    const admin = adminOf(context);
    if (admin === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, openShifts, unitOfWork, audit, ids, clock } = this.deps;
    const config = settings.get(market.marketId);
    const refused = whenOn(config.settings.state);
    if (refused !== undefined) return err(refused);
    if (!config.serviceAreaCodes.includes(input.serviceAreaCode)) return err(AREA_UNKNOWN);
    // Who to tell (handoff 98): the area's active gig couriers, read before the unit.
    const candidates = await this.deps.fleet.openShiftCandidates(
      context,
      input.serviceAreaCode,
      MAX_OFFER_PUSHES,
    );
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const shift = createOpenShift(
          { ...input, id: ids.next<'OpenShift'>(), createdBy: admin },
          clock.now(),
          config.timeZone,
          config.settings,
        );
        await openShifts.save(market, shift, undefined);
        await audit.record(
          context,
          openShiftCreated.entry(shift.id, {
            after: {
              startsAt: startOf(shift, config.timeZone),
              minutes: shift.minutes,
              wanted: shift.wanted,
            },
          }),
        );
        const now = clock.now();
        if (candidates.length > 0) {
          await this.deps.outbox.append(
            context,
            candidates.map((courierId) =>
              openShiftOffered.record({
                aggregateId: ids.next<'OpenShiftOffer'>(),
                aggregateVersion: 1,
                occurredAt: now,
                payload: { openShiftId: shift.id, courierId: courierId as Id },
              }),
            ),
          );
        }
        return ok(openShiftView(shift));
      }),
    );
  }
}

export interface OpenShiftRef {
  readonly openShiftId: Id<'OpenShift'>;
}

/** A dispatcher cancels an open shift before it starts. Rule `permissions [forecasting.open-shift.manage]`. */
export class CancelOpenShift extends UseCase<OpenShiftRef, OpenShiftView, ForecastingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.cancel-open-shift',
    rule: { kind: 'permissions', allOf: [OPEN_SHIFT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: OpenShiftRef): Outcome<OpenShiftView> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, openShifts, unitOfWork, audit, clock } = this.deps;
    const { timeZone } = settings.get(market.marketId);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const shift = await openShifts.find(market, input.openShiftId);
        if (shift === undefined) return err(OPEN_SHIFT_NOT_FOUND);
        const cancelled = cancelOpenShift(shift, clock.now(), timeZone);
        await openShifts.save(market, cancelled, shift.version);
        await audit.record(
          context,
          openShiftCancelled.entry(shift.id, { after: { takers: cancelled.claims.length } }),
        );
        return ok(openShiftView(cancelled));
      }),
    );
  }
}

export interface CourierOpenShiftView extends Omit<OpenShiftView, 'status'> {
  /** Whether the signed-in courier has taken it. */
  readonly mine: boolean;
  /** When this courier may take it (higher tiers book earlier, handoff 98). */
  readonly opensAt: Temporal.Instant;
}

export interface CourierOpenShifts {
  readonly timeZone: string;
  /** Whether open shifts are offered now (the forecast is on). */
  readonly offered: boolean;
  readonly shifts: readonly CourierOpenShiftView[];
}

const courierView = (
  shift: OpenShiftState,
  account: string,
  opensAt: Temporal.Instant,
): CourierOpenShiftView => {
  const view = openShiftView(shift);
  return {
    id: view.id,
    serviceAreaCode: view.serviceAreaCode,
    date: view.date,
    startMinute: view.startMinute,
    minutes: view.minutes,
    wanted: view.wanted,
    taken: view.taken,
    mine: shift.claims.some((claim) => claim.courierAccountId === account),
    opensAt,
  };
};

/**
 * The open shifts a courier may see: not cancelled, not started, within the horizon, each with
 * how many have taken it and whether the courier has. Empty unless the forecast is on. Rule
 * `permissions [forecasting.open-shift.claim]`, couriers only.
 */
export class ListOpenShiftsForCourier extends UseCase<
  Record<string, never>,
  CourierOpenShifts,
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.list-open-shifts-for-courier',
    rule: { kind: 'permissions', allOf: [OPEN_SHIFT_CLAIM.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<CourierOpenShifts> {
    const account = courierOf(context);
    if (account === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, openShifts, unitOfWork, clock } = this.deps;
    const config = settings.get(market.marketId);
    const { timeZone } = config;
    if (config.settings.state !== 'on') return ok({ timeZone, offered: false, shifts: [] });
    const now = clock.now();
    const today = localToday(now, timeZone);
    const last = today.add({ days: config.settings.horizonDays - 1 });
    const read = await unitOfWork.run(
      market,
      async () =>
        ok({
          shifts: await openShifts.between(market, today.toString(), last.toString()),
          rank: await this.deps.tiers.rankOf(market, account),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { shifts, rank } = read.value;
    return ok({
      timeZone,
      offered: true,
      shifts: shifts
        .filter((shift) => shift.status === 'open' && notStarted(shift, now, timeZone))
        .map((shift) =>
          courierView(shift, account, opensFor(shift, rank, config.earlyBookingMinutes, timeZone)),
        ),
    });
  }
}

/**
 * A gig courier takes an open shift. Only an active contractor; checks fleet before the unit
 * opens. Rule `permissions [forecasting.open-shift.claim]`, couriers only.
 */
export class ClaimOpenShift extends UseCase<
  OpenShiftRef,
  CourierOpenShiftView,
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.claim-open-shift',
    rule: { kind: 'permissions', allOf: [OPEN_SHIFT_CLAIM.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: OpenShiftRef): Outcome<CourierOpenShiftView> {
    const account = courierOf(context);
    if (account === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, openShifts, unitOfWork, audit, clock, fleet } = this.deps;
    const config = settings.get(market.marketId);
    const refused = whenOn(config.settings.state);
    if (refused !== undefined) return err(refused);
    const eligible = await fleet.mayTakeOpenShift(context, account);
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const shift = await openShifts.find(market, input.openShiftId);
        if (shift === undefined) return err(OPEN_SHIFT_NOT_FOUND);
        const that = await openShifts.claimsOn(market, account, shift.date);
        const rank = await this.deps.tiers.rankOf(market, account);
        const opensAt = opensFor(shift, rank, config.earlyBookingMinutes, config.timeZone);
        const taken = claimOpenShift(
          shift,
          { accountId: account, eligible, opensAt },
          that,
          clock.now(),
          config.timeZone,
          config.settings,
        );
        await openShifts.save(market, taken, shift.version);
        await audit.record(
          context,
          openShiftClaimed.entry(shift.id, { after: { takers: taken.claims.length } }),
        );
        return ok(courierView(taken, account, opensAt));
      }),
    );
  }
}

/**
 * A courier lets an open shift go before it starts; never penalised. Rule `permissions
 * [forecasting.open-shift.claim]`, couriers only.
 */
export class ReleaseOpenShift extends UseCase<
  OpenShiftRef,
  CourierOpenShiftView,
  ForecastingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.release-open-shift',
    rule: { kind: 'permissions', allOf: [OPEN_SHIFT_CLAIM.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ForecastingDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: OpenShiftRef): Outcome<CourierOpenShiftView> {
    const account = courierOf(context);
    if (account === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, openShifts, unitOfWork, audit, clock } = this.deps;
    const config = settings.get(market.marketId);
    const { timeZone } = config;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const shift = await openShifts.find(market, input.openShiftId);
        if (shift === undefined) return err(OPEN_SHIFT_NOT_FOUND);
        const released = releaseOpenShift(shift, account, clock.now(), timeZone);
        const rank = await this.deps.tiers.rankOf(market, account);
        const opensAt = opensFor(released, rank, config.earlyBookingMinutes, timeZone);
        await openShifts.save(market, released, shift.version);
        await audit.record(
          context,
          openShiftReleased.entry(shift.id, { after: { takers: released.claims.length } }),
        );
        return ok(courierView(released, account, opensAt));
      }),
    );
  }
}

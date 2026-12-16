import {
  err,
  ok,
  parseId,
  Temporal,
  type CallContext,
  type Clock,
  type Id,
  type IdGenerator,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { JOB_ASSIGN, OFFER_ANSWER, OFFER_VIEW } from '../../contracts/permissions';
import {
  automationPausedAudit,
  automationResumedAudit,
  courierManualOnlyAudit,
  directDeclinedAudit,
  jobManualOnlyAudit,
  statusCode,
  suggestionConfirmedAudit,
} from '../../domain/audit-actions';
import {
  assignDirectly,
  declineDirectAssignment,
  isParked,
  sendWave,
  setManualOnly,
  type DispatchJob,
} from '../../domain/dispatch-job';
import {
  DECLINE_REASONS,
  payBoostFor,
  type DeclineReason,
  type DispatchPause,
} from '../../domain/smart-dispatch';
import { courierOf, isAdmin } from '../callers';
import { accessDenied, jobNotFound, refusingBrokenRules, type DispatchFailure } from '../failure';
import type {
  CourierAccounts,
  CourierHoldRepository,
  DispatchJobRepository,
  DispatchPauseRepository,
  DispatchSettingsProvider,
} from '../ports';

/** Longest a pause may be set to end by itself. */
export const MAX_PAUSE_HOURS = 7 * 24;
/** Longest reason, in characters. */
export const MAX_PAUSE_REASON = 200;
const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export interface SmartDispatchDependencies {
  readonly jobs: DispatchJobRepository;
  readonly pauses: DispatchPauseRepository;
  readonly holds: CourierHoldRepository;
  readonly settings: DispatchSettingsProvider;
  readonly couriers: CourierAccounts;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly unitOfWork: UnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const invalid = (message: string): DispatchFailure => ({ code: 'validation.failed', message });

const actorId = (context: CallContext): string =>
  context.actor.kind === 'authenticated' ? context.actor.accountId : 'system';

/** One line of 1 to {@link MAX_PAUSE_REASON} characters, no control or format characters. */
export function pauseReasonOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const reason = value.trim();
  if (reason === '' || [...reason].length > MAX_PAUSE_REASON) return undefined;
  if (/[\p{Cc}\p{Cf}]/u.test(reason)) return undefined;
  return reason;
}

// ---------------------------------------------------------------------------------------------

export interface PauseAutomationInput {
  /** null or absent: the whole Market. */
  readonly serviceAreaCode?: string | null;
  readonly reason: string;
  /** When it ends by itself (ISO instant); absent: until a dispatcher resumes. */
  readonly resumeAt?: string | null;
}

/**
 * A dispatcher pauses automatic dispatch for the Market or one area, with a reason, optionally
 * until a time (owner decision 5). While it holds, new and due jobs of that scope are parked for
 * a dispatcher; offers already out run their course. Audited. Rule
 * `permissions [dispatch.job.assign]`, admins only.
 */
export class PauseAutomation extends UseCase<PauseAutomationInput, DispatchPause, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.pause-automation',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PauseAutomationInput,
  ): Promise<Result<DispatchPause, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const reason = pauseReasonOf(input.reason);
    if (reason === undefined) return err(invalid('reason must be one line of 1 to 200 characters'));
    const area = input.serviceAreaCode ?? null;
    if (area !== null && !AREA_CODE.test(area))
      return err(invalid('serviceAreaCode is not a code'));
    const now = this.deps.clock.now();
    let resumeAt: Temporal.Instant | null = null;
    if (input.resumeAt !== undefined && input.resumeAt !== null && input.resumeAt !== '') {
      try {
        resumeAt = Temporal.Instant.from(input.resumeAt);
      } catch {
        return err(invalid('resumeAt must be a time'));
      }
      if (
        Temporal.Instant.compare(resumeAt, now) <= 0 ||
        Temporal.Instant.compare(resumeAt, now.add({ hours: MAX_PAUSE_HOURS })) > 0
      ) {
        return err(invalid('resumeAt must be in the next 7 days'));
      }
    }
    const pause: DispatchPause = {
      id: this.deps.ids.next<'DispatchPause'>(),
      serviceAreaCode: area,
      reason,
      pausedBy: actorId(context),
      pausedAt: now,
      resumeAt,
      endedAt: null,
    };
    const { market } = context;
    return this.deps.unitOfWork.run(market, async () => {
      await this.deps.pauses.insert(market, pause);
      await this.deps.audit.record(
        context,
        automationPausedAudit.entry(pause.id, {
          after: { scope: area === null ? 'market' : 'area', resumeAt },
        }),
      );
      return ok(pause);
    });
  }
}

/**
 * A dispatcher resumes automatic dispatch: the pause ends at once, and on the next sweep the
 * parked jobs of its scope are offered again (unless another pause, a manual mode or "manual
 * only" still holds them). Audited. Rule `permissions [dispatch.job.assign]`, admins only.
 */
export class ResumeAutomation extends UseCase<
  { readonly pauseId: string },
  DispatchPause,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.resume-automation',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly pauseId: string },
  ): Promise<Result<DispatchPause, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const notFound: DispatchFailure = {
      code: 'dispatch.pause-not-found',
      message: 'No such pause',
    };
    const id = parseId<'DispatchPause'>(input.pauseId);
    if (!id.ok) return err(notFound);
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(market, async () => {
      const pause = await this.deps.pauses.findById(market, id.value);
      if (pause === undefined) return err(notFound);
      const ended = await this.deps.pauses.end(market, id.value, actorId(context), now);
      if (!ended) return err({ code: 'dispatch.pause-ended', message: 'The pause has ended' });
      await this.deps.audit.record(
        context,
        automationResumedAudit.entry(pause.id, {
          before: { scope: pause.serviceAreaCode === null ? 'market' : 'area' },
        }),
      );
      return ok({ ...pause, endedAt: now });
    });
  }
}

// ---------------------------------------------------------------------------------------------

export interface SetDeliveryManualOnlyInput {
  readonly deliveryId: string;
  readonly manualOnly: boolean;
}

/**
 * A dispatcher marks a delivery "manual only" (offers out are withdrawn; the sweep never offers
 * or assigns it) or gives it back to automatic dispatch (its next wave is due now). Audited. Rule
 * `permissions [dispatch.job.assign]`, admins only.
 */
export class SetDeliveryManualOnly extends UseCase<
  SetDeliveryManualOnlyInput,
  DispatchJob,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.set-delivery-manual-only',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetDeliveryManualOnlyInput,
  ): Promise<Result<DispatchJob, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const { jobs, outbox, audit, unitOfWork, clock } = this.deps;
    const { market } = context;
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const job = await jobs.findByDelivery(market, deliveryId.value);
        if (job === undefined) return err(jobNotFound());
        const change = setManualOnly(job, input.manualOnly, clock.now());
        if (change.job === job) return ok(job);
        await jobs.update(market, change.job);
        if (change.events.length > 0) await outbox.append(context, change.events);
        await audit.record(
          context,
          jobManualOnlyAudit.entry(job.id, {
            before: { manualOnly: job.manualOnly === true, status: statusCode(job.status) },
            after: { manualOnly: input.manualOnly, status: statusCode(change.job.status) },
          }),
        );
        return ok(change.job);
      }),
    );
  }
}

export interface SetCourierManualOnlyInput {
  readonly courierId: string;
  readonly manualOnly: boolean;
}

/**
 * A dispatcher keeps a courier out of automatic dispatch (never offered or assigned by the
 * sweep; a dispatcher may still assign them) or lets them back in. The courier must be an active
 * courier account of the Market, asked as the dispatcher. Audited. Rule
 * `permissions [dispatch.job.assign]`, admins only.
 */
export class SetCourierManualOnly extends UseCase<
  SetCourierManualOnlyInput,
  { readonly courierId: string; readonly manualOnly: boolean },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.set-courier-manual-only',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetCourierManualOnlyInput,
  ): Promise<
    Result<{ readonly courierId: string; readonly manualOnly: boolean }, DispatchFailure>
  > {
    if (!isAdmin(context)) return err(accessDenied());
    const notActive: DispatchFailure = {
      code: 'dispatch.courier-not-active',
      message: 'The courier is not an active courier of this Market',
    };
    const courierId = parseId<'Courier'>(input.courierId);
    if (!courierId.ok) return err(notActive);
    // Releasing a hold needs no active account (an offboarded courier may keep a stale one).
    if (input.manualOnly) {
      const active = await this.deps.couriers.isActive(context, courierId.value);
      if (active === undefined) return err(accessDenied());
      if (!active) return err(notActive);
    }
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run(market, async () => {
      const changed = await this.deps.holds.set(
        market,
        courierId.value,
        input.manualOnly,
        actorId(context),
        now,
      );
      if (changed) {
        await this.deps.audit.record(
          context,
          courierManualOnlyAudit.entry(courierId.value, {
            before: { manualOnly: !input.manualOnly },
            after: { manualOnly: input.manualOnly },
          }),
        );
      }
      return ok({ courierId: courierId.value, manualOnly: input.manualOnly });
    });
  }
}

// ---------------------------------------------------------------------------------------------

export interface ConfirmSuggestionInput {
  readonly deliveryId: string;
  /** The courier the dispatcher saw on the board: a newer suggestion is refused as stale. */
  readonly courierId: string;
}

const staleSuggestion = (): DispatchFailure => ({
  code: 'dispatch.suggestion-stale',
  message: 'The suggestion changed; look at the board again',
});

/**
 * A dispatcher confirms the smart dispatcher's suggestion in assisted mode (owner decision 1):
 * an employee in shift is assigned directly when the feature is on, anyone else gets the offer.
 * The courier must still be an active courier, free (no pending offer or assigned job) and not
 * kept out of automatic dispatch; if not, the suggestion is dropped (the next sweep, within
 * seconds, suggests again) and the confirm is refused as `dispatch.suggestion-stale`. Audited.
 * Rule `permissions [dispatch.job.assign]`, admins only.
 */
export class ConfirmSuggestion extends UseCase<
  ConfirmSuggestionInput,
  DispatchJob,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.confirm-suggestion',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ConfirmSuggestionInput,
  ): Promise<Result<DispatchJob, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const courierId = parseId<'Courier'>(input.courierId);
    if (!courierId.ok) return err(staleSuggestion());
    const { jobs, holds, couriers, unitOfWork, clock, settings, outbox, audit, ids } = this.deps;
    const { market } = context;
    const rules = settings.get(market.marketId);
    const active = await couriers.isActive(context, courierId.value);
    if (active === undefined) return err(accessDenied());
    const now = clock.now();
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const job = await jobs.findByDelivery(market, deliveryId.value);
        if (job === undefined) return err(jobNotFound());
        const suggestion = job.suggestion;
        if (
          suggestion?.kind !== 'assisted' ||
          !isParked(job) ||
          suggestion.courierId !== courierId.value
        ) {
          return err(staleSuggestion());
        }
        const [busy, held] = await Promise.all([
          jobs.busyCouriers(market, [courierId.value], now),
          holds.held(market, [courierId.value]),
        ]);
        if (!active || busy.size > 0 || held.size > 0 || job.stops === undefined) {
          // Dropped, and due now: the sweep suggests a courier again.
          const { suggestion: dropped, ...rest } = job;
          void dropped;
          await jobs.update(market, { ...rest, nextActionAt: now, version: job.version + 1 });
          return err(staleSuggestion());
        }
        const candidate = {
          courierId: suggestion.courierId,
          vehicle: suggestion.vehicle,
          distanceMetres: 0,
          etaSeconds: suggestion.etaSeconds,
        };
        const direct = rules.smart.employeeDirect === 'on' && suggestion.action === 'direct';
        const change = direct
          ? assignDirectly(job, candidate, now)
          : sendWave(
              job,
              [candidate],
              now,
              { ...rules, waveSize: 1 },
              () => ids.next<'DispatchOffer'>(),
              payBoostFor(job.round + 1, rules.smart),
            );
        await jobs.update(market, change.job);
        await outbox.append(context, change.events);
        await audit.record(
          context,
          suggestionConfirmedAudit.entry(job.id, {
            before: { status: statusCode(job.status) },
            after: {
              status: statusCode(change.job.status),
              courierId: suggestion.courierId,
              action: direct ? 'direct' : 'offer',
            },
          }),
        );
        return ok(change.job);
      }),
    );
  }
}

// ---------------------------------------------------------------------------------------------

export interface DeclineDirectInput {
  readonly deliveryId: string;
  readonly reason: string;
}

/**
 * An employee declines a delivery given to them directly, with one of the reasons the Market
 * offers (owner decision 6), before pickup. The job goes back to offering at once (the sweep
 * sends the next wave within seconds) and the delivery back to dispatching
 * (`dispatch.assignment-declined`). The courier is the signed-in courier; a delivery not
 * directly theirs is refused as not found. Audited. Rule `permissions [dispatch.offer.answer]`,
 * couriers only.
 */
export class DeclineDirectAssignment extends UseCase<
  DeclineDirectInput,
  { readonly deliveryId: Id<'Delivery'> },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.decline-direct-assignment',
    rule: { kind: 'permissions', allOf: [OFFER_ANSWER.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeclineDirectInput,
  ): Promise<Result<{ readonly deliveryId: Id<'Delivery'> }, DispatchFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const { jobs, unitOfWork, clock, settings, outbox, audit } = this.deps;
    const { market } = context;
    const rules = settings.get(market.marketId);
    const reason = input.reason as DeclineReason;
    if (
      !(DECLINE_REASONS as readonly string[]).includes(input.reason) ||
      !rules.smart.declineReasons.includes(reason)
    ) {
      return err(invalid("reason is not one of the Market's reasons"));
    }
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const job = await jobs.findByDelivery(market, deliveryId.value);
        // Another courier's delivery is unknown to this one.
        if (
          job === undefined ||
          job.assignment?.courierId !== courierId ||
          job.assignment.method !== 'direct'
        ) {
          return err(jobNotFound());
        }
        const change = declineDirectAssignment(job, courierId, reason, clock.now());
        await jobs.update(market, change.job);
        await outbox.append(context, change.events);
        await audit.record(
          context,
          directDeclinedAudit.entry(job.id, {
            before: { status: statusCode(job.status) },
            after: { status: statusCode(change.job.status), reason },
          }),
        );
        return ok({ deliveryId: deliveryId.value });
      }),
    );
  }
}

/** What the courier app shows for a delivery the courier has: whether it may be declined. */
export interface DirectAssignmentView {
  readonly deliveryId: Id<'Delivery'>;
  /** Given directly (no offer): the courier may decline it with one of `declineReasons`. */
  readonly direct: boolean;
  readonly declineReasons: readonly DeclineReason[];
}

/**
 * The signed-in courier's view of a delivery they hold: whether it came to them directly, and
 * the reasons they may decline it with. A delivery not theirs is unknown (404). Rule
 * `permissions [dispatch.offer.view]`, couriers only.
 */
export class ViewDirectAssignment extends UseCase<
  { readonly deliveryId: string },
  DirectAssignmentView,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-direct-assignment',
    rule: { kind: 'permissions', allOf: [OFFER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SmartDispatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Promise<Result<DirectAssignmentView, DispatchFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.jobs.findByDelivery(market, deliveryId.value)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const job = read.value;
    if (job === undefined || job.assignment?.courierId !== courierId) return err(jobNotFound());
    const direct = job.status === 'ASSIGNED' && job.assignment.method === 'direct';
    return ok({
      deliveryId: deliveryId.value,
      direct,
      declineReasons: direct ? this.deps.settings.get(market.marketId).smart.declineReasons : [],
    });
  }
}

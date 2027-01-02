import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  ok,
  type CallContext,
  type Clock,
  type Id,
  type IdGenerator,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  assignDirectly,
  holdForDispatcher,
  holdWithSuggestion,
  isParked,
  resumeOffering,
  sendWave,
  sweep,
  withShadow,
  withStops,
  type DispatchJob,
  type JobChange,
  type OfferStops,
} from '../domain/dispatch-job';
import { busyActs, type BusyCandidate } from '../domain/busy-couriers';
import type { DispatchSettings } from '../domain/dispatch-settings';
import type { RankedCandidate } from '../domain/matching';
import { JOB_EXHAUSTED } from '../domain/events/dispatch-events';
import {
  effectiveMode,
  payBoostFor,
  type DispatchMode,
  type DispatchPause,
  type EffectiveMode,
  type ScoredCandidate,
  type Suggestion,
} from '../domain/smart-dispatch';
import {
  COURIER_SAFETY_RULES,
  NO_SAFETY,
  withAvoiders,
  type CourierSafetyRules,
  type JobSafety,
} from './courier-safety';
import { stopsOf } from './offer-stops';
import {
  DELIVERY_FACTS,
  DISPATCH_JOB_REPOSITORY,
  DISPATCH_PAUSES,
  DISPATCH_SETTINGS,
  SMART_DISPATCH_METRICS,
  type DeliveryFacts,
  type DispatchJobRepository,
  type DispatchPauseRepository,
  type DispatchSettingsProvider,
  type SmartDispatchMetrics,
} from './ports';
import {
  asCandidate,
  candidateIds,
  SmartRanking,
  smartWanted,
  withoutCouriers,
  type Ranking,
} from './smart-ranking';

/** What advancing one job did. */
export type Advanced = 'unchanged' | 'advanced' | 'stale';

/** A job read and ranked, before its unit (handoff 82: the batch ranks all due jobs first). */
export interface PlannedAdvance {
  readonly jobId: Id<'DispatchJob'>;
  readonly mode: DispatchMode;
  /** The due wave waits for the next batch. */
  readonly hold: boolean;
  readonly settings: DispatchSettings;
  readonly now: Temporal.Instant;
  readonly stops?: OfferStops;
  readonly ranking?: Ranking;
}

/** Batch matching's answer for one job (handoff 82). */
export interface BatchHint {
  readonly state: 'shadow' | 'on';
  /** The courier the batch gave the job; absent when it gave none. */
  readonly pick?: Id<'Courier'>;
  /** The couriers the batch gave other jobs. */
  readonly taken: ReadonlySet<string>;
}

/** The smart order less couriers who carry a job whose feature is only in shadow. */
export function actingSmart(
  ranking: Ranking,
  settings: DispatchSettings,
): readonly ScoredCandidate[] | undefined {
  const busy = ranking.busy;
  if (ranking.smart === undefined || busy === undefined || busy.size === 0) return ranking.smart;
  return ranking.smart.filter((candidate) => {
    const why = busy.get(candidate.courierId);
    return why === undefined || busyActs(why.kind, settings.smart);
  });
}

/**
 * An order with the batch's courier first (from the smart order when the order lacks them) and
 * without the couriers the batch gave other jobs.
 */
export function pinBatch(
  order: readonly RankedCandidate[],
  smart: readonly ScoredCandidate[],
  batch: BatchHint,
): RankedCandidate[] {
  const rest = order.filter(
    (candidate) => candidate.courierId !== batch.pick && !batch.taken.has(candidate.courierId),
  );
  if (batch.pick === undefined) return rest;
  const inOrder = order.find((candidate) => candidate.courierId === batch.pick);
  const scored = smart.find((candidate) => candidate.courierId === batch.pick);
  const pick = inOrder ?? (scored === undefined ? undefined : asCandidate(scored));
  return pick === undefined ? rest : [pick, ...rest];
}

/** The mode a job runs in now: its area's, a time window's, a pause's or its own. */
export function modeOf(
  job: DispatchJob,
  settings: DispatchSettings,
  pauses: readonly DispatchPause[],
  now: Temporal.Instant,
): EffectiveMode {
  return effectiveMode({
    marketMode: settings.mode,
    smart: settings.smart,
    serviceAreaCode: job.requirements.serviceAreaCode,
    now,
    timeZone: settings.timeZone,
    pauses,
    manualOnly: job.manualOnly === true,
  });
}

/**
 * Moves one job forward in time: opens it, expires offers, and when a wave is due acts by the
 * job's mode (handoff 80):
 *
 * - `manual` (the Market's, the area's, a time window's, a pause, or the delivery's own "manual
 *   only"): parks the job for a dispatcher; nothing is offered.
 * - `assisted`: parks the job with the smart dispatcher's suggestion for a dispatcher to
 *   confirm.
 * - `automatic`: gives the job directly to an employee in shift (feature `employeeDirect` on),
 *   or sends the next wave, ranked by cost (feature `scoring` on) or by distance; with a pay
 *   boost from the configured round. A feature in shadow records its choice on the job for the
 *   board and the agreement metric, and acts on nothing.
 *
 * Candidates are read before the unit opens, since they come from other modules; the unit
 * reloads the job and applies the change to what it finds. Run by the system actor only (the
 * sweep and the event subscribers): delivery, fleet and tracking are asked as the system.
 */
@Injectable()
export class JobAdvancer {
  constructor(
    @Inject(DISPATCH_JOB_REPOSITORY) private readonly jobs: DispatchJobRepository,
    @Inject(DISPATCH_SETTINGS) private readonly settings: DispatchSettingsProvider,
    @Inject(DISPATCH_PAUSES) private readonly pauses: DispatchPauseRepository,
    @Inject(DELIVERY_FACTS) private readonly facts: DeliveryFacts,
    @Inject(OUTBOX_WRITER) private readonly outbox: OutboxWriter,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly ranking: SmartRanking,
    @Inject(SMART_DISPATCH_METRICS) private readonly metrics: SmartDispatchMetrics,
    // Package 91: unsafe zones hold jobs; avoided places move couriers last. Absent: no rule.
    @Optional()
    @Inject(COURIER_SAFETY_RULES)
    private readonly safety?: CourierSafetyRules,
  ) {}

  private readonly logger = new Logger('JobAdvancer');

  /** Safety's read of a job; a failed read holds nothing and moves nobody (logged). */
  private async safetyOf(context: CallContext, job: DispatchJob): Promise<JobSafety> {
    if (this.safety === undefined) return NO_SAFETY;
    const points = [
      job.requirements.pickup,
      ...(job.stops === undefined ? [] : [job.stops.dropoff]),
    ];
    try {
      return await this.safety.forJob(context, {
        serviceAreaCode: job.requirements.serviceAreaCode,
        points,
      });
    } catch (error) {
      this.logger.warn({ msg: 'dispatch.safety-read-failed', jobId: job.id, error: String(error) });
      return NO_SAFETY;
    }
  }

  /**
   * `pauses`: the Market's active pauses when the caller read them already (the sweep).
   * `holdWave`: a due wave waits for the next batch (handoff 82); offer timeouts and the rest
   * still run. Unset: waits exactly when batch matching is on.
   */
  async advance(
    context: CallContext,
    jobId: Id<'DispatchJob'>,
    known?: { readonly pauses: readonly DispatchPause[]; readonly holdWave?: boolean },
  ): Promise<Advanced> {
    const planned = await this.plan(context, jobId, known);
    if (planned === 'unchanged') return 'unchanged';
    return this.commit(context, planned);
  }

  /**
   * Reads the job and, when a wave is due in automatic or assisted mode, ranks its couriers:
   * the half of {@link advance} before the unit, which the batch takes for every due job first
   * (handoff 82). `unchanged` when there is nothing to do.
   */
  async plan(
    context: CallContext,
    jobId: Id<'DispatchJob'>,
    known?: { readonly pauses: readonly DispatchPause[]; readonly holdWave?: boolean },
  ): Promise<PlannedAdvance | 'unchanged'> {
    const { market } = context;
    const settings = this.settings.get(market.marketId);
    const now = this.clock.now();

    const read = await this.unitOfWork.run(
      market,
      async () =>
        ok({
          job: await this.jobs.findById(market, jobId),
          pauses: known?.pauses ?? (await this.pauses.active(market, now)),
        }),
      { readOnly: true },
    );
    if (!read.ok || read.value.job === undefined) return 'unchanged';
    const found = read.value.job;
    const { pauses } = read.value;
    const effective = modeOf(found, settings, pauses, now).mode;
    // An unsafe zone over the job's stops holds it for a dispatcher (package 91).
    const safety = effective === 'manual' ? NO_SAFETY : await this.safetyOf(context, found);
    const mode = safety.held ? 'manual' : effective;
    // A parked job stays parked without a write (Hassan M3): in manual, and in assisted once it
    // holds its suggestion.
    if (isParked(found)) {
      if (mode === 'manual') return 'unchanged';
      if (mode === 'assisted' && found.suggestion?.kind === 'assisted') return 'unchanged';
    }
    const manual = mode === 'manual';
    // With batch matching on, a wave waits for the batch unless the batch itself asks.
    const hold = (known?.holdWave ?? settings.smart.batch.state === 'on') && mode === 'automatic';
    const resume = (job: DispatchJob) => (manual ? job : resumeOffering(job, now));
    const preview = sweep(resume(found), now, settings);
    if (!preview.changed && (!preview.waveDue || hold)) return 'unchanged';
    const waveWanted = preview.waveDue && !manual && !hold;
    const stops =
      waveWanted && preview.job.stops === undefined
        ? await this.stopsFor(context, preview.job)
        : undefined;
    const ranked = waveWanted
      ? await this.ranking.rank(context, preview.job, settings, stops, {
          smart: smartWanted(settings) || mode === 'assisted',
        })
      : undefined;
    // Couriers who asked not to be sent to a stop go last, or are left out (package 91); the
    // drop-off may only be known now.
    const jobSafety =
      ranked === undefined || stops === undefined || preview.job.stops !== undefined
        ? safety
        : await this.safetyOf(context, { ...preview.job, stops });
    const ranking =
      ranked === undefined || jobSafety.avoiders.length === 0
        ? ranked
        : {
            ...ranked,
            classic: withAvoiders(ranked.classic, jobSafety),
            ...(ranked.smart === undefined ? {} : { smart: withAvoiders(ranked.smart, jobSafety) }),
          };
    return {
      jobId,
      mode,
      hold,
      settings,
      now,
      ...(stops === undefined ? {} : { stops }),
      ...(ranking === undefined ? {} : { ranking }),
    };
  }

  /** The half of {@link advance} in the unit, with the batch's choice when there is one. */
  async commit(
    context: CallContext,
    planned: PlannedAdvance,
    batch?: BatchHint,
  ): Promise<Advanced> {
    const { market } = context;
    const { jobId, mode, settings, now, stops, ranking } = planned;
    const manual = mode === 'manual';
    const resume = (job: DispatchJob) => (manual ? job : resumeOffering(job, now));
    try {
      const saved = await this.unitOfWork.run(market, async () => {
        const job = await this.jobs.findById(market, jobId);
        if (job === undefined) return ok(false);
        const swept = sweep(resume(job), now, settings);
        let change: JobChange = swept;
        let changed = swept.changed;
        const ready = stops === undefined ? swept.job : withStops(swept.job, stops);
        // A wave found due only now (a race with an answer), or with no stops to show, waits
        // for the next sweep.
        if (swept.waveDue && manual) {
          change = { job: holdForDispatcher(swept.job), events: swept.events };
          changed = true;
        } else if (
          swept.waveDue &&
          !planned.hold &&
          ranking !== undefined &&
          ready.stops !== undefined
        ) {
          const decided = this.decide(
            ready,
            await this.stillFree(market, ranking, now),
            mode === 'assisted' ? 'assisted' : 'automatic',
            settings,
            now,
            batch,
          );
          change = { job: decided.job, events: [...swept.events, ...decided.events] };
          changed = true;
        }
        if (!changed) return ok(false);
        // One saved change, one version step, however many steps the domain took.
        const next = { ...change.job, version: job.version + 1 };
        await this.jobs.update(market, next);
        if (change.events.length > 0) await this.outbox.append(context, change.events);
        if (change.events.some((event) => event.type === JOB_EXHAUSTED.type)) {
          this.metrics.jobEnded(market.marketId, 'exhausted');
        }
        return ok(true);
      });
      return saved.ok && saved.value ? 'advanced' : 'unchanged';
    } catch (error) {
      if (error instanceof StaleAggregateError) return 'stale';
      throw error;
    }
  }

  /**
   * The ranking less the couriers who became busy since it was read (Hassan L1, package 81).
   * Inside the unit: the candidates are locked first, so a unit that offers or assigns one of
   * them elsewhere has committed (and is seen here) or waits until this unit ends.
   */
  private async stillFree(
    market: CallContext['market'],
    ranking: Ranking,
    now: Temporal.Instant,
  ): Promise<Ranking> {
    const ids = candidateIds(ranking);
    if (ids.length === 0) return ranking;
    await this.jobs.lockCouriers(market, ids);
    const carrying: ReadonlyMap<string, BusyCandidate> = ranking.busy ?? new Map();
    const busy = new Set<string>(
      await this.jobs.busyCouriers(
        market,
        ids.filter((id) => !carrying.has(id)),
        now,
      ),
    );
    // A courier who carries a job stays a candidate only while dispatch holds exactly the
    // assigned jobs it held when ranked (no new one, no pickup since), they hold no offer and
    // are on no released route (handoff 82, Hassan H1).
    if (carrying.size > 0) {
      const committed = await this.jobs.commitments(
        market,
        [...carrying.keys()] as Id<'Courier'>[],
        now,
      );
      for (const [courierId, why] of carrying) {
        const assigned = committed.assigned.get(courierId)?.length ?? 0;
        if (
          committed.offered.has(courierId) ||
          committed.onRoute.has(courierId) ||
          why.assigned === undefined ||
          assigned !== why.assigned
        ) {
          busy.add(courierId);
        }
      }
    }
    return busy.size === 0 ? ranking : withoutCouriers(ranking, busy);
  }

  /** What a due wave becomes in this mode. */
  private decide(
    job: DispatchJob,
    ranking: Ranking,
    mode: 'automatic' | 'assisted',
    settings: DispatchSettings,
    now: Temporal.Instant,
    batch?: BatchHint,
  ): JobChange {
    const { smart } = settings;
    const marketId = job.marketId;
    // Couriers who carry a job act only with their feature on; in shadow they are shown only.
    const acting = actingSmart(ranking, settings);
    const smartTop = ranking.smart?.[0];
    const nextId = () => this.ids.next<'DispatchOffer'>();
    const wave = (candidates: Parameters<typeof sendWave>[1]) =>
      sendWave(
        job,
        candidates,
        now,
        { ...settings, waveSize: ranking.waveSize },
        nextId,
        payBoostFor(job.round + 1, smart),
      );

    if (mode === 'assisted') {
      const pick: ScoredCandidate | undefined = acting?.[0];
      // Nobody to suggest: the round still counts, so the job is exhausted to a dispatcher in time.
      if (pick === undefined) return wave([]);
      const suggestion = this.suggestionOf('assisted', pick, ranking, settings, now);
      this.metrics.etaSource(marketId, pick.cost.etaKind);
      return { job: holdWithSuggestion(job, suggestion), events: [] };
    }

    const scoring = smart.scoring === 'on' && acting !== undefined;
    let order = scoring ? (acting ?? []).map(asCandidate) : ranking.classic;
    // Batch matching on: the batch's courier first; couriers it gave other jobs left out.
    if (batch?.state === 'on') order = pinBatch(order, acting ?? [], batch);
    const first = order[0];
    const firstScored =
      first === undefined ? undefined : ranking.smart?.find((s) => s.courierId === first.courierId);
    let change: JobChange;
    if (smart.employeeDirect === 'on' && firstScored?.employed === true) {
      change = assignDirectly(job, asCandidate(firstScored), now);
      this.metrics.jobEnded(marketId, 'assigned');
    } else {
      change = wave(order);
    }
    if (firstScored !== undefined) this.metrics.etaSource(marketId, firstScored.cost.etaKind);
    if (first !== undefined && ranking.busy?.has(first.courierId) === true) {
      this.metrics.busyChosen(marketId, ranking.busy.get(first.courierId)?.kind ?? 'soon-free');
    }

    // Shadow: show what the feature in shadow would have done, and count agreement.
    const batchPick =
      batch?.pick === undefined
        ? undefined
        : ranking.smart?.find((s) => s.courierId === batch.pick);
    const shadowBusy =
      smartTop !== undefined &&
      ranking.busy?.has(smartTop.courierId) === true &&
      !busyActs(ranking.busy.get(smartTop.courierId)?.kind ?? 'soon-free', smart);
    const shadowTop = batch?.state === 'shadow' && batchPick !== undefined ? batchPick : smartTop;
    if (
      shadowTop !== undefined &&
      (smart.scoring === 'shadow' ||
        smart.employeeDirect === 'shadow' ||
        batch?.state === 'shadow' ||
        shadowBusy)
    ) {
      const shadow = {
        ...this.suggestionOf('shadow', shadowTop, ranking, settings, now),
        actualCourierId: first?.courierId ?? null,
        ...(batch?.pick === undefined ? {} : { batchCourierId: batch.pick }),
      };
      if (smart.scoring === 'shadow' && smartTop !== undefined) {
        this.metrics.shadowCompared(marketId, 'scoring', smartTop.courierId === first?.courierId);
      }
      if (smart.employeeDirect === 'shadow' && smartTop !== undefined) {
        this.metrics.shadowCompared(marketId, 'direct', !smartTop.employed);
      }
      if (batch?.state === 'shadow' && batch.pick !== undefined) {
        this.metrics.shadowCompared(marketId, 'batch', batch.pick === first?.courierId);
      }
      if (shadowBusy && smartTop !== undefined) {
        const kind = ranking.busy?.get(smartTop.courierId)?.kind ?? 'soon-free';
        this.metrics.shadowCompared(marketId, kind, smartTop.courierId === first?.courierId);
      }
      if (change.job.status === 'OFFERING') {
        change = { job: withShadow(change.job, shadow), events: change.events };
      }
    }
    return change;
  }

  private suggestionOf(
    kind: Suggestion['kind'],
    pick: ScoredCandidate,
    ranking: Ranking,
    settings: DispatchSettings,
    now: Temporal.Instant,
  ): Suggestion {
    const busy = ranking.busy?.get(pick.courierId);
    return {
      kind,
      courierId: pick.courierId,
      vehicle: pick.vehicle,
      action: settings.smart.employeeDirect !== 'off' && pick.employed ? 'direct' : 'offer',
      employed: pick.employed,
      etaSeconds: pick.etaSeconds,
      cost: pick.cost,
      at: now,
      ...(busy === undefined
        ? {}
        : {
            busy: {
              kind: busy.kind,
              ...(busy.detourSeconds === undefined ? {} : { detourSeconds: busy.detourSeconds }),
              ...(busy.assigned === undefined ? {} : { assigned: busy.assigned }),
            },
          }),
    };
  }

  private async stopsFor(context: CallContext, job: DispatchJob): Promise<OfferStops | undefined> {
    const delivery = await this.facts.forDispatch(context, job.deliveryId);
    return delivery === undefined
      ? undefined
      : stopsOf(delivery, this.settings.get(context.market.marketId));
  }
}

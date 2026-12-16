import { Inject, Injectable } from '@nestjs/common';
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
import type { DispatchSettings } from '../domain/dispatch-settings';
import { JOB_EXHAUSTED } from '../domain/events/dispatch-events';
import {
  effectiveMode,
  payBoostFor,
  type DispatchPause,
  type EffectiveMode,
  type ScoredCandidate,
  type Suggestion,
} from '../domain/smart-dispatch';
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
  ) {}

  /** `pauses`: the Market's active pauses when the caller read them already (the sweep). */
  async advance(
    context: CallContext,
    jobId: Id<'DispatchJob'>,
    known?: { readonly pauses: readonly DispatchPause[] },
  ): Promise<Advanced> {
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
    const { mode } = modeOf(found, settings, pauses, now);
    // A parked job stays parked without a write (Hassan M3): in manual, and in assisted once it
    // holds its suggestion.
    if (isParked(found)) {
      if (mode === 'manual') return 'unchanged';
      if (mode === 'assisted' && found.suggestion?.kind === 'assisted') return 'unchanged';
    }
    const manual = mode === 'manual';
    const resume = (job: DispatchJob) => (manual ? job : resumeOffering(job, now));
    const preview = sweep(resume(found), now, settings);
    if (!preview.changed && !preview.waveDue) return 'unchanged';
    const waveWanted = preview.waveDue && !manual;
    const stops =
      waveWanted && preview.job.stops === undefined
        ? await this.stopsFor(context, preview.job)
        : undefined;
    const ranking = waveWanted
      ? await this.ranking.rank(context, preview.job, settings, stops, {
          smart: smartWanted(settings) || mode === 'assisted',
        })
      : undefined;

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
        } else if (swept.waveDue && ranking !== undefined && ready.stops !== undefined) {
          const decided = this.decide(
            ready,
            await this.stillFree(market, ranking, now),
            mode === 'assisted' ? 'assisted' : 'automatic',
            settings,
            now,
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
    const busy = await this.jobs.busyCouriers(market, ids, now);
    return busy.size === 0 ? ranking : withoutCouriers(ranking, busy);
  }

  /** What a due wave becomes in this mode. */
  private decide(
    job: DispatchJob,
    ranking: Ranking,
    mode: 'automatic' | 'assisted',
    settings: DispatchSettings,
    now: Temporal.Instant,
  ): JobChange {
    const { smart } = settings;
    const marketId = job.marketId;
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
      const pick: ScoredCandidate | undefined = smartTop;
      // Nobody to suggest: the round still counts, so the job is exhausted to a dispatcher in time.
      if (pick === undefined) return wave([]);
      const suggestion = this.suggestionOf('assisted', pick, settings, now);
      this.metrics.etaSource(marketId, pick.cost.etaKind);
      return { job: holdWithSuggestion(job, suggestion), events: [] };
    }

    const scoring = smart.scoring === 'on' && ranking.smart !== undefined;
    const order = scoring ? (ranking.smart ?? []).map(asCandidate) : ranking.classic;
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

    // Shadow: show what the feature in shadow would have done, and count agreement.
    if (
      smartTop !== undefined &&
      (smart.scoring === 'shadow' || smart.employeeDirect === 'shadow')
    ) {
      const shadow = {
        ...this.suggestionOf('shadow', smartTop, settings, now),
        actualCourierId: first?.courierId ?? null,
      };
      if (smart.scoring === 'shadow') {
        this.metrics.shadowCompared(marketId, 'scoring', smartTop.courierId === first?.courierId);
      }
      if (smart.employeeDirect === 'shadow') {
        this.metrics.shadowCompared(marketId, 'direct', !smartTop.employed);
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
    settings: DispatchSettings,
    now: Temporal.Instant,
  ): Suggestion {
    return {
      kind,
      courierId: pick.courierId,
      vehicle: pick.vehicle,
      action: settings.smart.employeeDirect !== 'off' && pick.employed ? 'direct' : 'offer',
      employed: pick.employed,
      etaSeconds: pick.etaSeconds,
      cost: pick.cost,
      at: now,
    };
  }

  private async stopsFor(context: CallContext, job: DispatchJob): Promise<OfferStops | undefined> {
    const delivery = await this.facts.forDispatch(context, job.deliveryId);
    return delivery === undefined
      ? undefined
      : stopsOf(delivery, this.settings.get(context.market.marketId));
  }
}

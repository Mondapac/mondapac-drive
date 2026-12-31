import {
  err,
  ok,
  type CallContext,
  type Id,
  type PendingEvent,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { jobRescuedAudit, statusCode } from '../../domain/audit-actions';
import { assignManually, type DispatchJob } from '../../domain/dispatch-job';
import type { DispatchSettings } from '../../domain/dispatch-settings';
import {
  chooseRescuer,
  closeRecord,
  compareUrgency,
  dueAt,
  mayRescueAutomatically,
  observe,
  predictArrival,
  type Legs,
  type Observation,
  type WatchPhase,
  type WatchRecord,
  type WatchState,
} from '../../domain/eta-watch';
import { DELIVERY_DELAYED } from '../../domain/events/dispatch-events';
import { isSystem } from '../callers';
import { accessDenied, refusingBrokenRules, type DispatchFailure } from '../failure';
import type {
  DeliveryFacts,
  DeliveryForDispatch,
  DispatchJobRepository,
  DispatchSettingsProvider,
  PickupTravelTimes,
} from '../ports';
import {
  currentEtaSeconds,
  rescueCandidates,
  type RescueCandidatesDependencies,
} from './rescue-candidates';
import type { CourierLocator, EtaWatchMetrics, EtaWatchRepository } from './rescue-ports';

/** Collected deliveries are watched this long after their job was opened, at most. */
export const COLLECTED_LOOKBACK_HOURS = 24;

/** The most automatic rescues (or shadow choices) one check makes; the rest wait. */
export const RESCUES_PER_CHECK = 20;

/** Delivery statuses while a delivery is still on its way. */
const BEFORE_PICKUP = new Set(['ASSIGNED', 'AT_PICKUP']);
const AFTER_PICKUP = new Set(['PICKED_UP', 'AT_DROPOFF']);
const WAITING = new Set(['SCHEDULED', 'DISPATCHING']);

export interface WatchSummary {
  /** False when the watch is off or its interval has not passed. */
  readonly ran: boolean;
  readonly watched: number;
  readonly counts: Readonly<Record<WatchState, number>>;
  readonly notices: number;
  readonly rescued: number;
  readonly shadowRescues: number;
}

export interface WatchDeliveryEtasDependencies extends RescueCandidatesDependencies {
  readonly watch: EtaWatchRepository;
  readonly facts: DeliveryFacts;
  readonly locator: CourierLocator;
  readonly settings: DispatchSettingsProvider;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly metrics?: EtaWatchMetrics;
  readonly travel: PickupTravelTimes;
  readonly jobs: DispatchJobRepository;
}

const NONE: Readonly<Record<WatchState, number>> = { 'on-track': 0, 'at-risk': 0, late: 0 };

/**
 * The delay watch (handoff 96), run by the `dispatch.watch-etas` job, rule `system`. When the
 * Market's watch is on and its interval has passed since the last check, every open delivery
 * (waiting for a courier, heading to the pickup, on its way to the drop-off) gets a predicted
 * arrival from the courier's live position and road times (OSRM, or the straight line; never a
 * paid source) and is marked on track, at risk or late against the time it is due. Records are
 * saved in one unit with the `dispatch.delivery-delayed` events that tell the recipient or the
 * merchant (once each). Then, cold goods first, at-risk deliveries a courier is heading to the
 * pickup for (or that nobody took) get automatic rescue: in shadow the choice is recorded, on
 * it is made (an employee on shift, unless the Market allows anyone), audited as the system. A
 * dispatcher's assignment is never undone. A full check closes the records it no longer saw.
 */
export class WatchDeliveryEtas extends UseCase<
  Record<string, never>,
  WatchSummary,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.watch-delivery-etas',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WatchDeliveryEtasDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<WatchSummary, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { watch, unitOfWork, clock, settings: provider } = this.deps;
    const { market } = context;
    const settings = provider.get(market.marketId);
    const rules = settings.etaWatch;
    const idle: WatchSummary = {
      ran: false,
      watched: 0,
      counts: NONE,
      notices: 0,
      rescued: 0,
      shadowRescues: 0,
    };
    if (rules.state !== 'on') return ok(idle);
    const now = clock.now();
    const listed = await unitOfWork.run(
      market,
      async () => {
        const last = await watch.lastCheck(market);
        if (last !== undefined && now.since(last).total('seconds') < rules.intervalSeconds - 1) {
          return ok(undefined);
        }
        const since = now.subtract({ hours: COLLECTED_LOOKBACK_HOURS });
        const ids = await watch.watchableJobs(market, since, rules.maxDeliveries + 1);
        const jobs: DispatchJob[] = [];
        for (const id of ids.slice(0, rules.maxDeliveries)) {
          const job = await this.deps.jobs.findById(market, id);
          if (job !== undefined) jobs.push(job);
        }
        return ok({ jobs, truncated: ids.length > rules.maxDeliveries });
      },
      { readOnly: true },
    );
    if (!listed.ok) return listed;
    if (listed.value === undefined) return ok(idle);
    const { jobs, truncated } = listed.value;

    // Reads outside any unit: delivery's facts, live positions and road times.
    const seen: { job: DispatchJob; observation?: Observation }[] = [];
    for (const job of jobs) {
      seen.push({ job, ...(await this.observation(context, job, settings, now)) });
    }

    const written = await unitOfWork.run(market, async () => {
      const ids = seen.map(({ job }) => job.deliveryId);
      const previous = await watch.find(market, ids);
      const records: WatchRecord[] = [];
      const events: PendingEvent[] = [];
      for (const { job, observation } of seen) {
        const before = previous.get(job.deliveryId);
        if (observation === undefined) {
          if (before !== undefined && !before.closed) records.push(closeRecord(before, now));
          continue;
        }
        const { record, notice } = observe(before, observation, now, rules);
        records.push(record);
        if (notice !== undefined) {
          events.push(
            DELIVERY_DELAYED.record({
              aggregateId: job.deliveryId,
              aggregateVersion: Number(record.notifiedRecipient) + Number(record.notifiedMerchant),
              occurredAt: now,
              payload: {
                deliveryId: job.deliveryId,
                dueAt: record.dueAt,
                predictedAt: notice.predictedAt,
                lateMinutes: notice.lateMinutes,
                notifyRecipient: notice.recipient,
                notifyMerchant: notice.merchant,
              },
            }),
          );
        }
      }
      await watch.save(market, records);
      if (events.length > 0) await this.deps.outbox.append(context, events);
      // A full check saw every open delivery: the rest left the watch.
      if (!truncated) await watch.closeUnseen(market, now);
      return ok({ records, notices: events.length });
    });
    if (!written.ok) return written;
    const { records, notices } = written.value;

    const counts = { ...NONE };
    for (const record of records) if (!record.closed) counts[record.state] += 1;
    this.deps.metrics?.checked(market.marketId, counts);

    const rescue = await this.rescueAll(
      context,
      settings,
      records,
      new Map(jobs.map((job) => [job.deliveryId as string, job])),
      now,
    );
    return ok({
      ran: true,
      watched: records.filter((record) => !record.closed).length,
      counts,
      notices,
      ...rescue,
    });
  }

  /** One delivery's observation, or undefined when it left the watch (ended, cancelled). */
  private async observation(
    context: CallContext,
    job: DispatchJob,
    settings: DispatchSettings,
    now: Temporal.Instant,
  ): Promise<{ observation?: Observation }> {
    if (job.status === 'CANCELLED' || job.status === 'WAITING') return {};
    const delivery = await this.deps.facts.forDispatch(context, job.deliveryId);
    if (delivery === undefined) return {};
    const phase = phaseOf(job, delivery);
    if (phase === undefined) return {};
    const courierId = phase === 'awaiting-courier' ? null : (job.assignment?.courierId ?? null);
    const vehicle = job.assignment?.vehicle ?? job.requirements.minimumVehicle;
    const legs: { -readonly [K in keyof Legs]: Legs[K] } = {};
    let legSeconds: number | null = null;
    if (phase !== 'to-dropoff') {
      legSeconds = await this.seconds(
        context,
        settings,
        delivery.pickup.point,
        delivery.dropoff.point,
        vehicle,
      );
      legs.pickupToDropoffSeconds = legSeconds;
    }
    if (courierId !== null) {
      const atStop = delivery.status === 'AT_PICKUP' || delivery.status === 'AT_DROPOFF';
      const target = phase === 'to-pickup' ? delivery.pickup.point : delivery.dropoff.point;
      let seconds: number | undefined;
      if (atStop) seconds = 0;
      else {
        const position = await this.deps.locator.positionOf(context, courierId);
        if (position !== undefined) {
          seconds = await this.seconds(context, settings, position, target, vehicle);
        }
      }
      if (phase === 'to-pickup') legs.toPickupSeconds = seconds;
      else legs.toDropoffSeconds = seconds;
    }
    const predicted = predictArrival(phase, now, legs, {
      serviceMinutesPerStop: settings.serviceMinutesPerStop,
      unassignedAssumeMinutes: settings.etaWatch.unassignedAssumeMinutes,
    });
    return {
      observation: {
        deliveryId: job.deliveryId,
        phase,
        due: dueAt(
          {
            createdAt: job.createdAt,
            ...(delivery.window === undefined ? {} : { window: delivery.window }),
          },
          settings.onDemandTargetMinutes,
        ),
        predicted,
        courierId,
        temperature: job.requirements.temperature,
        legSeconds,
      },
    };
  }

  /** Road seconds by the Market's watch source, the straight line when routing has none. */
  private async seconds(
    context: CallContext,
    settings: DispatchSettings,
    from: { readonly lat: number; readonly lng: number },
    to: { readonly lat: number; readonly lng: number },
    vehicle: DispatchJob['requirements']['minimumVehicle'],
  ): Promise<number> {
    const { market } = context;
    if (settings.etaWatch.etaSource === 'osrm') {
      const road = await this.deps.travel.secondsTo(market, [from], to, vehicle, 'osrm');
      const first = road?.[0];
      if (first !== undefined && first !== null) return first;
    }
    return this.deps.travel.straightSeconds(market, from, to, vehicle);
  }

  /** Automatic rescue of the at-risk deliveries, most urgent (cold) first. */
  private async rescueAll(
    context: CallContext,
    settings: DispatchSettings,
    records: readonly WatchRecord[],
    jobs: ReadonlyMap<string, DispatchJob>,
    now: Temporal.Instant,
  ): Promise<{ rescued: number; shadowRescues: number }> {
    const rules = settings.etaWatch.autoRescue;
    if (rules.state === 'off') return { rescued: 0, shadowRescues: 0 };
    let rescued = 0;
    let shadowRescues = 0;
    const due = records
      .filter((record) => {
        const job = jobs.get(record.deliveryId);
        return (
          job !== undefined &&
          mayRescueAutomatically(
            record,
            {
              status: job.status,
              manualOnly: job.manualOnly === true,
              assignmentMethod: job.assignment?.method ?? null,
              assignedCourierId: job.assignment?.courierId ?? null,
            },
            rules,
          )
        );
      })
      .sort(compareUrgency)
      .slice(0, RESCUES_PER_CHECK);
    for (const record of due) {
      const job = jobs.get(record.deliveryId) as DispatchJob;
      const candidates = await rescueCandidates(this.deps, context, job, settings, record, {
        skipHeld: true,
      });
      // Nobody took an exhausted job: the soonest candidate helps (no current time to beat).
      const exhausted = job.status === 'EXHAUSTED';
      const current = exhausted ? Number.MAX_SAFE_INTEGER : currentEtaSeconds(record, job, now);
      const choice = chooseRescuer(current, candidates, rules);
      if (choice === undefined) continue;
      const gain = exhausted ? null : choice.gainMinutes;
      const candidate = candidates.find((c) => c.courierId === choice.courierId);
      if (candidate === undefined) continue;
      if (rules.state === 'shadow') {
        const saved = await this.deps.unitOfWork.run(context.market, async () => {
          await this.deps.watch.save(context.market, [
            {
              ...record,
              shadowRescue: { courierId: choice.courierId, gainMinutes: gain ?? 0, at: now },
            },
          ]);
          return ok(true);
        });
        if (saved.ok) {
          shadowRescues += 1;
          this.deps.metrics?.rescued(context.market.marketId, 'shadow');
        }
        continue;
      }
      const moved = await this.move(
        context,
        job,
        record,
        choice.courierId,
        candidate.vehicle,
        gain,
        now,
      );
      if (moved) {
        rescued += 1;
        this.deps.metrics?.rescued(context.market.marketId, 'automatic');
      }
    }
    return { rescued, shadowRescues };
  }

  /** Moves one job to the rescuer in one unit, unless it changed since it was read. */
  private async move(
    context: CallContext,
    read: DispatchJob,
    record: WatchRecord,
    courierId: Id<'Courier'>,
    vehicle: DispatchJob['requirements']['minimumVehicle'],
    gain: number | null,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { market } = context;
    const { jobs, watch, outbox, audit, unitOfWork } = this.deps;
    const result = await unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const job = await jobs.findById(market, read.id);
        // A dispatcher acted, or the job moved on: leave it.
        if (job === undefined || job.version !== read.version) return ok(false);
        await jobs.lockCouriers(market, [courierId]);
        const busy = await jobs.busyCouriers(market, [courierId], now);
        if (busy.has(courierId)) return ok(false);
        const change = assignManually(job, courierId, vehicle, now);
        await jobs.update(market, change.job);
        await outbox.append(context, change.events);
        await audit.record(
          context,
          jobRescuedAudit.entry(job.id, {
            before: {
              status: statusCode(job.status),
              courierId: (job.assignment?.courierId as Id | undefined) ?? null,
            },
            after: {
              status: statusCode(change.job.status),
              courierId,
              vehicle,
              automatic: true,
              gainMinutes: gain,
            },
          }),
        );
        await watch.save(market, [
          {
            ...record,
            courierId,
            phase: 'to-pickup',
            shadowRescue: null,
            lastRescue: { courierId, at: now, method: 'automatic' },
            autoRescues: record.autoRescues + 1,
          },
        ]);
        return ok(true);
      }),
    );
    return result.ok && result.value;
  }
}

/** Where a delivery is, from its job and delivery's status; undefined once it is not on its way. */
export function phaseOf(
  job: DispatchJob,
  delivery: Pick<DeliveryForDispatch, 'status'>,
): WatchPhase | undefined {
  const status = delivery.status;
  if (AFTER_PICKUP.has(status)) return 'to-dropoff';
  if (job.status === 'COLLECTED') return undefined;
  if (BEFORE_PICKUP.has(status) && job.assignment !== undefined) return 'to-pickup';
  if (job.status === 'OFFERING' || job.status === 'EXHAUSTED') {
    return WAITING.has(status) || BEFORE_PICKUP.has(status) ? 'awaiting-courier' : undefined;
  }
  if (job.status === 'ASSIGNED' && WAITING.has(status)) return 'to-pickup';
  return undefined;
}

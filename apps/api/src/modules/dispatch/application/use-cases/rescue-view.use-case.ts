import {
  err,
  ok,
  parseId,
  type CallContext,
  type Id,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { JOB_ASSIGN, JOB_VIEW } from '../../contracts/permissions';
import type { DispatchJob } from '../../domain/dispatch-job';
import {
  chooseRescuer,
  compareUrgency,
  gainMinutes,
  type EtaWatchSettings,
  type WatchRecord,
} from '../../domain/eta-watch';
import { isAdmin } from '../callers';
import { accessDenied, jobNotFound, type DispatchFailure } from '../failure';
import type { DispatchSettingsProvider } from '../ports';
import {
  currentEtaSeconds,
  rescueCandidates,
  type RescueCandidatesDependencies,
  type RescueOption,
} from './rescue-candidates';
import type { EtaWatchRepository } from './rescue-ports';

/** The most at-risk and late deliveries the board lists. */
export const MAX_WATCH_ALERTS = 500;

export interface EtaWatchView {
  readonly settings: Pick<EtaWatchSettings, 'state' | 'intervalSeconds' | 'aiExplanation'> & {
    readonly autoRescue: EtaWatchSettings['autoRescue']['state'];
  };
  readonly checkedAt: Temporal.Instant | null;
  /** At risk and late, most urgent first (cold goods, late, most late). */
  readonly items: readonly WatchRecord[];
}

export interface ViewEtaWatchDependencies {
  readonly watch: EtaWatchRepository;
  readonly settings: DispatchSettingsProvider;
  readonly unitOfWork: RescueCandidatesDependencies['unitOfWork'];
}

/**
 * The delay watch for the dispatch board (handoff 96): the Market's watch settings, when it
 * last checked, and every open delivery at risk or late, most urgent first. Ids, times and
 * minutes only. Empty while the watch is off. Rule `permissions [dispatch.job.view]`, admins.
 */
export class ViewEtaWatch extends UseCase<Record<string, never>, EtaWatchView, DispatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-eta-watch',
    rule: { kind: 'permissions', allOf: [JOB_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewEtaWatchDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<EtaWatchView, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const { market } = context;
    const rules = this.deps.settings.get(market.marketId).etaWatch;
    const settings = {
      state: rules.state,
      intervalSeconds: rules.intervalSeconds,
      aiExplanation: rules.aiExplanation,
      autoRescue: rules.autoRescue.state,
    };
    if (rules.state !== 'on') return ok({ settings, checkedAt: null, items: [] });
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          items: await this.deps.watch.alerts(market, MAX_WATCH_ALERTS),
          checkedAt: (await this.deps.watch.lastCheck(market)) ?? null,
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok({
      settings,
      checkedAt: read.value.checkedAt,
      items: [...read.value.items].sort(compareUrgency),
    });
  }
}

export interface RescueOptions {
  readonly deliveryId: Id<'Delivery'>;
  readonly rescuable: boolean;
  /** Why not: the parcel is with the courier, or the job is over. */
  readonly reason: 'collected' | 'not-open' | null;
  readonly current: {
    readonly courierId: Id<'Courier'> | null;
    readonly etaSeconds: number | null;
  };
  readonly candidates: readonly (RescueOption & { readonly gainMinutes: number | null })[];
  /** The soonest candidate saving at least the Market's minutes; null when none does. */
  readonly suggestedCourierId: Id<'Courier'> | null;
}

export interface ViewRescueOptionsDependencies extends RescueCandidatesDependencies {
  readonly watch: EtaWatchRepository;
  readonly settings: DispatchSettingsProvider;
}

/**
 * The couriers a dispatcher may move a delivery to (handoff 96), soonest at the drop-off first,
 * with the minutes each saves against the courier who has it now, and the suggested one. Ids,
 * vehicles, distances and seconds only, never a position. Not rescuable once the parcel is
 * collected or the job is over. Rule `permissions [dispatch.job.assign]`, admins only.
 */
export class ViewRescueOptions extends UseCase<
  { readonly deliveryId: string },
  RescueOptions,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-rescue-options',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewRescueOptionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Promise<Result<RescueOptions, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const { market } = context;
    const { jobs, watch, unitOfWork, clock } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => {
        const job = await jobs.findByDelivery(market, deliveryId.value);
        const records = await watch.find(market, [deliveryId.value]);
        return ok({ job, record: records.get(deliveryId.value) });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { job, record } = read.value;
    if (job === undefined) return err(jobNotFound());
    const now = clock.now();
    const currentCourier = job.assignment?.courierId ?? null;
    const currentEta = currentEtaSeconds(record, job, now);
    const closed = notRescuable(job);
    if (closed !== null) {
      return ok({
        deliveryId: deliveryId.value,
        rescuable: false,
        reason: closed,
        current: { courierId: currentCourier, etaSeconds: currentEta },
        candidates: [],
        suggestedCourierId: null,
      });
    }
    const settings = this.deps.settings.get(market.marketId);
    const candidates = await rescueCandidates(this.deps, context, job, settings, record, {
      skipHeld: false,
    });
    const suggested = chooseRescuer(currentEta ?? Number.MAX_SAFE_INTEGER, candidates, {
      minGainMinutes: settings.etaWatch.autoRescue.minGainMinutes,
      employeesOnly: false,
    });
    return ok({
      deliveryId: deliveryId.value,
      rescuable: true,
      reason: null,
      current: { courierId: currentCourier, etaSeconds: currentEta },
      candidates: candidates.map((candidate) => ({
        ...candidate,
        gainMinutes: currentEta === null ? null : gainMinutes(currentEta, candidate.etaSeconds),
      })),
      suggestedCourierId: suggested?.courierId ?? null,
    });
  }
}

/** Why a job cannot be rescued, or null when it can. */
export function notRescuable(job: DispatchJob): 'collected' | 'not-open' | null {
  if (job.status === 'COLLECTED') return 'collected';
  if (job.status === 'CANCELLED') return 'not-open';
  return null;
}

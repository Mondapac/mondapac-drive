import {
  err,
  ok,
  type CallContext,
  type Clock,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { JOB_VIEW } from '../../contracts/permissions';
import { BOARD_JOB_STATUSES } from '../../domain/board';
import { isAdmin } from '../callers';
import { accessDenied, type DispatchFailure } from '../failure';
import {
  effectiveMode,
  type DispatchMode,
  type DispatchPause,
  type EffectiveMode,
  type FeatureState,
} from '../../domain/smart-dispatch';
import type {
  BoardJob,
  CourierHoldRepository,
  DispatchBoardReads,
  DispatchPauseRepository,
  DispatchSettingsProvider,
} from '../ports';

/** The most held couriers the board lists. */
export const MAX_BOARD_HOLDS = 200;

/** The most open jobs one board read returns; `truncated` says when there were more. */
export const MAX_BOARD_JOBS = 500;

export interface DispatchBoard {
  /** The Market's dispatch settings the board shows its timers and due times with. */
  readonly settings: {
    readonly offerTimeoutSeconds: number;
    readonly maxRounds: number;
    readonly onDemandTargetMinutes: number;
    /** The Market's default mode; a job's own mode may differ (area, window, pause). */
    readonly mode: DispatchMode;
    /** Smart dispatch's features (handoff 80). */
    readonly scoring: FeatureState;
    readonly employeeDirect: FeatureState;
  };
  /** Each job with the mode it runs in now and why. */
  readonly jobs: readonly (BoardJob & { readonly mode: EffectiveMode })[];
  readonly truncated: boolean;
  /** Pauses of automatic dispatch in force (owner decision 5). */
  readonly pauses: readonly DispatchPause[];
  /** Couriers kept out of automatic dispatch. */
  readonly heldCouriers: readonly {
    readonly courierId: string;
    readonly setAt: Temporal.Instant;
  }[];
}

export interface ViewDispatchBoardDependencies {
  readonly reads: DispatchBoardReads;
  readonly settings: DispatchSettingsProvider;
  readonly pauses: DispatchPauseRepository;
  readonly holds: CourierHoldRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * The dispatch board's jobs (handoff 63): every job waiting, offering, assigned or exhausted,
 * with its round, the offers still out and the assignment. Ids, statuses and times only; the
 * stops are delivery's. Rule `permissions [dispatch.job.view]`, admins only.
 */
export class ViewDispatchBoard extends UseCase<
  Record<string, never>,
  DispatchBoard,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.view-dispatch-board',
    rule: { kind: 'permissions', allOf: [JOB_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewDispatchBoardDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<DispatchBoard, DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const { reads, settings, unitOfWork, pauses, holds, clock } = this.deps;
    const { market } = context;
    const now = clock.now();
    const read = await unitOfWork.run(
      market,
      async () =>
        ok({
          jobs: await reads.openJobs(market, BOARD_JOB_STATUSES, MAX_BOARD_JOBS + 1),
          pauses: await pauses.active(market, now),
          held: await holds.list(market, MAX_BOARD_HOLDS),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const rules = settings.get(market.marketId);
    const { offerTimeoutSeconds, maxRounds, onDemandTargetMinutes, mode, smart } = rules;
    return ok({
      settings: {
        offerTimeoutSeconds,
        maxRounds,
        onDemandTargetMinutes,
        mode,
        scoring: smart.scoring,
        employeeDirect: smart.employeeDirect,
      },
      jobs: read.value.jobs.slice(0, MAX_BOARD_JOBS).map((job) => ({
        ...job,
        mode: effectiveMode({
          marketMode: mode,
          smart,
          serviceAreaCode: job.serviceAreaCode,
          now,
          timeZone: rules.timeZone,
          pauses: read.value.pauses,
          manualOnly: job.manualOnly,
        }),
      })),
      truncated: read.value.jobs.length > MAX_BOARD_JOBS,
      pauses: read.value.pauses,
      heldCouriers: read.value.held,
    });
  }
}

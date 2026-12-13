import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { JOB_VIEW } from '../../contracts/permissions';
import { BOARD_JOB_STATUSES } from '../../domain/board';
import { isAdmin } from '../callers';
import { accessDenied, type DispatchFailure } from '../failure';
import type { BoardJob, DispatchBoardReads, DispatchSettingsProvider } from '../ports';

/** The most open jobs one board read returns; `truncated` says when there were more. */
export const MAX_BOARD_JOBS = 500;

export interface DispatchBoard {
  /** The Market's dispatch settings the board shows its timers and due times with. */
  readonly settings: {
    readonly offerTimeoutSeconds: number;
    readonly maxRounds: number;
    readonly onDemandTargetMinutes: number;
    /** Manual: no offers go out, the dispatcher assigns every delivery. */
    readonly mode: 'automatic' | 'manual';
  };
  readonly jobs: readonly BoardJob[];
  readonly truncated: boolean;
}

export interface ViewDispatchBoardDependencies {
  readonly reads: DispatchBoardReads;
  readonly settings: DispatchSettingsProvider;
  readonly unitOfWork: UnitOfWork;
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
    const { reads, settings, unitOfWork } = this.deps;
    const { market } = context;
    const read = await unitOfWork.run(
      market,
      async () => ok(await reads.openJobs(market, BOARD_JOB_STATUSES, MAX_BOARD_JOBS + 1)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { offerTimeoutSeconds, maxRounds, onDemandTargetMinutes, mode } = settings.get(
      market.marketId,
    );
    return ok({
      settings: { offerTimeoutSeconds, maxRounds, onDemandTargetMinutes, mode },
      jobs: read.value.slice(0, MAX_BOARD_JOBS),
      truncated: read.value.length > MAX_BOARD_JOBS,
    });
  }
}

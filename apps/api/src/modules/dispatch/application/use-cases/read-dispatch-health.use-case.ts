import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { OFFER_STATUSES, type JobStatus, type OfferStatus } from '../../domain/dispatch-job';
import { isSystem } from '../callers';
import { accessDenied, type DispatchFailure } from '../failure';
import type { DispatchHealthReads } from '../ports';

/** The window the offer and assignment figures cover. */
export const HEALTH_WINDOW_MINUTES = 60;
/** The most assignments one snapshot reads for its timings. */
export const MAX_TIMED_ASSIGNMENTS = 2000;
/** Jobs still needing a courier, or (EXHAUSTED) a dispatcher. */
export const WATCHED_JOB_STATUSES = [
  'WAITING',
  'OFFERING',
  'EXHAUSTED',
] as const satisfies readonly JobStatus[];

export interface TimeToAssign {
  readonly p50Seconds: number;
  readonly p90Seconds: number;
  readonly maxSeconds: number;
}

export interface DispatchHealth {
  /** Offers sent in the window, per status (every status, 0 when none). */
  readonly offers: Readonly<Record<OfferStatus, number>>;
  /** Jobs assigned in the window. */
  readonly assigned: number;
  /** From the moment a job could be dispatched to its assignment, over the window; null: none. */
  readonly timeToAssign: TimeToAssign | null;
  /** Jobs per watched status, now. */
  readonly openJobs: Readonly<Record<(typeof WATCHED_JOB_STATUSES)[number], number>>;
}

export interface ReadDispatchHealthDependencies {
  readonly reads: DispatchHealthReads;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/** The value at the nearest rank of the sorted list (p in 0..1). */
export function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1]!;
}

/**
 * Dispatch's monitoring snapshot of one Market (handoff 58): offers answered, time to assign and
 * the jobs waiting for a courier, as counts and durations; no courier and no address. Read-only.
 * Rule `system`: run by the dispatch monitoring job only.
 */
export class ReadDispatchHealth extends UseCase<
  Record<string, never>,
  DispatchHealth,
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.read-dispatch-health',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadDispatchHealthDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<DispatchHealth, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { reads, unitOfWork, clock } = this.deps;
    const { market } = context;
    const since = clock.now().subtract({ minutes: HEALTH_WINDOW_MINUTES });
    const read = await unitOfWork.run(
      market,
      async () =>
        ok({
          offers: await reads.offersSentSince(market, since),
          timings: await reads.assignedSince(market, since, MAX_TIMED_ASSIGNMENTS),
          jobs: await reads.jobsByStatus(market, WATCHED_JOB_STATUSES),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { offers, timings, jobs } = read.value;
    const seconds = timings
      .map((t) => Math.max(0, t.assignedAt.epochMilliseconds - t.readyAt.epochMilliseconds) / 1000)
      .sort((a, b) => a - b);
    return ok({
      offers: Object.fromEntries(
        OFFER_STATUSES.map((status) => [status, offers[status] ?? 0]),
      ) as Record<OfferStatus, number>,
      assigned: timings.length,
      timeToAssign:
        seconds.length === 0
          ? null
          : {
              p50Seconds: percentile(seconds, 0.5),
              p90Seconds: percentile(seconds, 0.9),
              maxSeconds: seconds[seconds.length - 1]!,
            },
      openJobs: {
        WAITING: jobs.WAITING ?? 0,
        OFFERING: jobs.OFFERING ?? 0,
        EXHAUSTED: jobs.EXHAUSTED ?? 0,
      },
    });
  }
}

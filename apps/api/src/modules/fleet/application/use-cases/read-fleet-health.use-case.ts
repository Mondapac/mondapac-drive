import { err, ok, type CallContext, type Clock, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isSystem } from '../access';
import { forbidden, type FleetFailure } from '../failure';
import type { FleetHealthReads, OpenCourierJob } from '../ports';

/**
 * A job open longer than this is stuck (docs/runbooks/stuck-courier.md): longer than any
 * same-day delivery. Tighten it once the pilot shows real durations.
 */
export const STUCK_JOB_HOURS = 12;
/** The most stuck jobs one run names; the count covers the rest. */
export const STUCK_JOBS_NAMED = 50;

export interface FleetHealth {
  /** Couriers per shift state other than `offline`. */
  readonly onShift: Readonly<Record<string, number>>;
  /** Open jobs assigned more than {@link STUCK_JOB_HOURS} ago. */
  readonly stuckJobs: number;
  /** The oldest of them, at most {@link STUCK_JOBS_NAMED}. */
  readonly oldestStuck: readonly OpenCourierJob[];
}

export interface ReadFleetHealthDependencies {
  readonly reads: FleetHealthReads;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * The fleet's monitoring snapshot of one Market (handoff 58): couriers on shift and jobs stuck
 * open, as counts, delivery ids and times; nothing personal. Read-only. Rule `system`: run by
 * the fleet's monitoring jobs only.
 */
export class ReadFleetHealth extends UseCase<Record<string, never>, FleetHealth, FleetFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'fleet.read-fleet-health',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadFleetHealthDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<FleetHealth, FleetFailure>> {
    if (!isSystem(context)) return err(forbidden());
    const { reads, unitOfWork, clock } = this.deps;
    const { market } = context;
    const before = clock.now().subtract({ hours: STUCK_JOB_HOURS });
    const read = await unitOfWork.run(
      market,
      async () => {
        const onShift = await reads.couriersOnShift(market);
        const stuck = await reads.openJobsAssignedBefore(market, before, STUCK_JOBS_NAMED);
        return ok({ onShift, stuckJobs: stuck.total, oldestStuck: stuck.oldest });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok(read.value);
  }
}

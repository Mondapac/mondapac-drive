import {
  err,
  ok,
  type CallContext,
  type Clock,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { releaseOnReady, type DispatchJob } from '../../domain/dispatch-job';
import { isSystem } from '../callers';
import { accessDenied, refusingBrokenRules, type DispatchFailure } from '../failure';
import type { JobAdvancer } from '../job-advancer';
import type { DispatchJobRepository } from '../ports';

export interface ReleaseReadyJobInput {
  /** The ready event's delivery: handled once per event and subscriber. */
  readonly delivery: EventDelivery;
  readonly deliveryId: Id<'Delivery'>;
}

export interface ReleaseReadyJobDependencies {
  readonly jobs: DispatchJobRepository;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly advancer: JobAdvancer;
}

/**
 * The seller said the order is ready (`delivery.order-ready` subscriber, package 101): a job
 * that ready gating held back opens now and sends its first wave. A job that is offering,
 * assigned, planned on a route, waiting for its window or gone is left as it is. Rule `system`.
 */
export class ReleaseReadyJob extends UseCase<
  ReleaseReadyJobInput,
  { readonly released: boolean },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.release-ready-job',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReleaseReadyJobDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReleaseReadyJobInput,
  ): Promise<Result<{ readonly released: boolean }, DispatchFailure>> {
    if (!isSystem(context)) return err(accessDenied());
    const { jobs, unitOfWork, clock, advancer } = this.deps;
    const { market } = context;
    const done = await unitOfWork.runOnce(market, input.delivery, () =>
      refusingBrokenRules<DispatchJob | null>(async () => {
        const job = await jobs.findByDelivery(market, input.deliveryId);
        if (job === undefined) return ok(null);
        const released = releaseOnReady(job, clock.now());
        if (released === undefined) return ok(null);
        await jobs.update(market, released);
        return ok(released);
      }),
    );
    if (!done.ok) return done;
    const job = done.value.handled ? done.value.value : null;
    if (job === null) return ok({ released: false });
    await advancer.advance(context, job.id);
    return ok({ released: true });
  }
}

import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ACCESS_DENIED, type ReportingFailure } from '../failure';
import type { DeliveryVolumes as Volumes, ReportFactStore } from '../ports';

/** The counts it answers. */
export type DeliveryVolumeCounts = Volumes;

export interface VolumesInput {
  readonly since: Temporal.Instant;
  readonly until: Temporal.Instant;
}

/**
 * The incidents report's denominator (handoff 92): deliveries booked in a period and not
 * cancelled, in all, by seller and by courier, from reporting's read model. Rule
 * `own-resources`, admins only (the incidents use case that calls it holds its own permission).
 * Counts only, no person named.
 */
export class DeliveryVolumes extends UseCase<VolumesInput, Volumes, ReportingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.delivery-volumes',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: { readonly store: ReportFactStore; readonly unitOfWork: UnitOfWork },
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: VolumesInput,
  ): Promise<Result<Volumes, ReportingFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return Promise.resolve(err(ACCESS_DENIED));
    }
    return this.deps.unitOfWork.run(
      context.market,
      async () => ok(await this.deps.store.volumes(context.market, input.since, input.until)),
      { readOnly: true },
    );
  }
}

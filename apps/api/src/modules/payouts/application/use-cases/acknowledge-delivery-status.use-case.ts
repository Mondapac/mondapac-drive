import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, type PayoutsFailure } from '../failure';

export interface AcknowledgedStatusInput {
  /** The event delivery of the subscriber that calls: the unit records it once, nothing else. */
  readonly event: EventDelivery;
}

/**
 * Records, once, that payouts read a delivery status change it has nothing to do for (every
 * status but `delivered`), so the event is settled rather than retried and dead-lettered as
 * "not consumed" (found by the package 59 end-to-end run). Rule `system`.
 */
export class AcknowledgeDeliveryStatus extends UseCase<
  AcknowledgedStatusInput,
  void,
  PayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.acknowledge-delivery-status',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AcknowledgedStatusInput,
  ): Promise<Result<void, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const once = await this.deps.unitOfWork.runOnce(context.market, input.event, () =>
      Promise.resolve(ok<void>(undefined)),
    );
    return once.ok ? ok(undefined) : once;
  }
}

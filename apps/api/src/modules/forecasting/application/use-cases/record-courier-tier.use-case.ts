import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ACCESS_DENIED, type ForecastingFailure } from '../failure';
import type { CourierTierStore } from '../ports';

export interface CourierTierInput {
  readonly courierId: string;
  readonly rank: number;
  readonly changedAt: Temporal.Instant;
  readonly event: EventDelivery;
}

/**
 * Keeps a courier's tier as incentives published it (handoff 98), once per event: higher tiers
 * take new open shifts earlier. Rule `system`.
 */
export class RecordCourierTier extends UseCase<CourierTierInput, void, ForecastingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'forecasting.record-courier-tier',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: { readonly tiers: CourierTierStore; readonly unitOfWork: UnitOfWork },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CourierTierInput,
  ): Promise<Result<void, ForecastingFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    if (!Number.isSafeInteger(input.rank) || input.rank < 0 || input.rank > 20) {
      return err({ code: 'validation.failed', message: 'A rank is 0 to 20' });
    }
    const { market } = context;
    const done = await this.deps.unitOfWork.runOnce(market, input.event, async () => {
      await this.deps.tiers.set(market, input.courierId, input.rank, input.changedAt);
      return ok<void>(undefined);
    });
    return done.ok ? ok<void>(undefined) : done;
  }
}

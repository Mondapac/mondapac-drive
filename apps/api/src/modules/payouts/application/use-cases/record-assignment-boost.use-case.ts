import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { assertPayBoost } from '../../domain/earnings';
import { isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type PayoutsFailure } from '../failure';

export interface AssignedBoostInput {
  readonly deliveryId: string;
  /** The courier who was assigned: its identity account id. */
  readonly courierId: string;
  /** The boost the assignment carries; null when it carries none (nothing is recorded). */
  readonly boostPercent: number | null;
  readonly boostCapMinor: number | null;
  /** The event delivery of the subscriber that calls: the unit then records it once. */
  readonly event: EventDelivery;
}

/**
 * Remembers the pay boost an assignment carries (from dispatch's courier-assigned event), so
 * the delivered earning of that courier can add it. An assignment without a boost records
 * nothing; the event is still settled in the inbox. A repeated event changes nothing. The boost
 * is kept per delivery and courier, so a courier reassigned away gets nothing from the boost of
 * someone else's assignment. Rule `system`.
 */
export class RecordAssignmentBoost extends UseCase<AssignedBoostInput, void, PayoutsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.record-assignment-boost',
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
    input: AssignedBoostInput,
  ): Promise<Result<void, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { ledger, settings: provider, unitOfWork, clock } = this.deps;
    return refusingBrokenRules(async () => {
      const { boostPercent, boostCapMinor } = input;
      const boost =
        boostPercent === null || boostCapMinor === null
          ? null
          : { percent: boostPercent, capMinor: boostCapMinor };
      if (boost !== null) assertPayBoost(boost);
      const currency = provider.get(market.marketId).currency;
      const once = await unitOfWork.runOnce(market, input.event, async () => {
        if (boost !== null) {
          await ledger.recordBoost(market, {
            deliveryId: input.deliveryId,
            courierId: input.courierId,
            boost,
            currency,
            recordedAt: clock.now(),
          });
        }
        return ok<void>(undefined);
      });
      return once.ok ? ok<void>(undefined) : once;
    });
  }
}

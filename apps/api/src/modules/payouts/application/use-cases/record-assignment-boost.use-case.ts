import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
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
  /** The event's instant and the dispatch job's version on it: which assignment is the latest. */
  readonly assignedAt: Temporal.Instant;
  readonly assignmentVersion: number;
  /** The event delivery of the subscriber that calls: the unit then records it once. */
  readonly event: EventDelivery;
}

/**
 * Remembers every assignment of a delivery and the pay boost it carries (from dispatch's
 * courier-assigned event), with or without a boost, so the delivered earning pays the boost of
 * the latest assignment only, and only to its courier (Hassan L2, package 81): a courier
 * reassigned away, or assigned again without a boost, gets nothing from an earlier boost. A
 * repeated event changes nothing. Rule `system`.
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
      if (!Number.isSafeInteger(input.assignmentVersion) || input.assignmentVersion < 0) {
        return err({ code: 'validation.failed', message: 'assignmentVersion is not a version' });
      }
      const once = await unitOfWork.runOnce(market, input.event, async () => {
        await ledger.recordBoost(market, {
          deliveryId: input.deliveryId,
          courierId: input.courierId,
          boost,
          currency,
          recordedAt: clock.now(),
          assignedAt: input.assignedAt,
          assignmentVersion: input.assignmentVersion,
        });
        return ok<void>(undefined);
      });
      return once.ok ? ok<void>(undefined) : once;
    });
  }
}

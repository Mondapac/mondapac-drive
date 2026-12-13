import { err, ok, type CallContext, type Money, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, type PayoutsFailure } from '../failure';

export interface DeliveryCostQuery {
  readonly deliveryId: string;
}

/**
 * What a delivered delivery cost in courier pay (package 71's report): the earning payouts
 * recorded for it, every courier included (an employee's at the same rates), tax not included.
 * Undefined until payouts has recorded the delivery. Called in process by reporting's
 * subscriber; no route reaches it. Rule `system`.
 */
export class DeliveryCourierCost extends UseCase<
  DeliveryCostQuery,
  Money | undefined,
  PayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.delivery-courier-cost',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  /** The courier pay of one delivery; throws when called outside the system context. */
  async costOf(context: CallContext, deliveryId: string): Promise<Money | undefined> {
    const result = await this.execute(context, { deliveryId });
    if (!result.ok) throw new Error(`payouts system read refused: ${result.error.code}`);
    return result.value;
  }

  protected async handle(
    context: CallContext,
    input: DeliveryCostQuery,
  ): Promise<Result<Money | undefined, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.ledger.deliveryEarning(market, input.deliveryId)),
      { readOnly: true },
    );
  }
}

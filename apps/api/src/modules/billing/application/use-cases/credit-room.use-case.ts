import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { adminOf } from '../callers';
import type { BillingDependencies } from '../dependencies';
import { ACCESS_DENIED, type BillingFailure } from '../failure';

/** What billing can still credit on one delivery (handoff 92). */
export interface CreditRoom {
  /** What the delivery was billed (fee lines), minor units; 0 when not billed yet. */
  readonly billed: bigint;
  /** What earlier credits took back, as a positive amount. */
  readonly credited: bigint;
  /** billed - credited, never below 0. */
  readonly remaining: bigint;
}

/**
 * The incidents module's read of how much a credit on a delivery may still be (handoff 92):
 * billing books one credit per delivery, capped at its billed fee less earlier credits. Rule
 * `own-resources`, admins only (the incidents use case that calls it holds its own permission).
 */
export class DeliveryCreditRoom extends UseCase<
  { readonly deliveryId: string },
  CreditRoom,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.credit-room',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly deliveryId: string },
  ): Promise<Result<CreditRoom, BillingFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<CreditRoom, BillingFailure>> => {
        const billed = await this.deps.lines.billedFor(market, input.deliveryId);
        const credited = await this.deps.lines.creditedFor(market, input.deliveryId);
        const remaining = billed.amount - credited;
        return ok({
          billed: billed.amount,
          credited,
          remaining: remaining > 0n ? remaining : 0n,
        });
      },
      { readOnly: true },
    );
  }
}

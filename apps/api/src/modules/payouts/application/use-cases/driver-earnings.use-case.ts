import {
  err,
  ok,
  Temporal,
  type CallContext,
  type Money,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, type PayoutsFailure } from '../failure';

/** What payouts recorded for one delivered delivery, as the agent hub reads it. */
export type DeliveryPay =
  /** Not recorded yet: payouts' own subscriber has not run. */
  | { readonly status: 'pending' }
  /** Recorded, but nothing earned per delivery (an employee). */
  | { readonly status: 'unpaid' }
  /** A contractor's earning, before tax, and when the delivery was made. */
  | {
      readonly status: 'paid';
      readonly courierId: string;
      readonly earning: Money;
      readonly occurredAt: Temporal.Instant;
    };

type Query =
  | { readonly kind: 'delivery'; readonly deliveryId: string }
  | { readonly kind: 'courier'; readonly courierId: string };

type Answer = DeliveryPay | boolean;

/**
 * The agent hub's reads of courier pay (driver recruiting, 2026-12-13): what a contractor earned
 * for one delivery (its ledger earning, before tax), and whether a courier was recorded for any
 * delivery yet. Called in process by the agents module; no route reaches it. Rule `system`.
 */
export class DriverEarnings extends UseCase<Query, Answer, PayoutsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.driver-earnings',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  /** The pay of one delivered delivery; throws when called outside the system context. */
  async payOf(context: CallContext, deliveryId: string): Promise<DeliveryPay> {
    const result = await this.execute(context, { kind: 'delivery', deliveryId });
    if (!result.ok) throw new Error(`payouts system read refused: ${result.error.code}`);
    return result.value as DeliveryPay;
  }

  /** Whether payouts recorded any delivery of the courier; throws outside the system context. */
  async hasDeliveries(context: CallContext, courierId: string): Promise<boolean> {
    const result = await this.execute(context, { kind: 'courier', courierId });
    if (!result.ok) throw new Error(`payouts system read refused: ${result.error.code}`);
    return result.value as boolean;
  }

  protected async handle(
    context: CallContext,
    input: Query,
  ): Promise<Result<Answer, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { ledger, unitOfWork } = this.deps;
    return unitOfWork.run<Answer, PayoutsFailure>(
      market,
      async () => {
        if (input.kind === 'courier') {
          const count = await ledger.deliveriesSince(
            market,
            input.courierId,
            Temporal.Instant.fromEpochMilliseconds(0),
          );
          return ok(count > 0);
        }
        const entry = await ledger.findByReference(market, `earning:${input.deliveryId}`);
        if (entry !== undefined) {
          return ok({
            status: 'paid',
            courierId: entry.courierId,
            earning: entry.amount,
            occurredAt: entry.occurredAt,
          });
        }
        const recorded = await ledger.deliveryEarning(market, input.deliveryId);
        return ok(recorded === undefined ? { status: 'pending' } : { status: 'unpaid' });
      },
      { readOnly: true },
    );
  }
}

import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AgentsDependencies } from '../dependencies';
import { ACCESS_DENIED, type AgentsFailure } from '../failure';

interface Query {
  readonly courierIds: readonly string[];
}

/** The most drivers one read asks about. */
export const MAX_REFERRAL_FACTS = 500;

/**
 * Incentives' read of driver recruiting (handoff 98's referral bonus): when each named driver's
 * first referral to an agent started, for drivers an admin did not end a referral of. Instants
 * only, no agent named. Called in process by incentives' use cases; no route reaches it. Rule
 * `system`.
 */
export class DriverReferralFacts extends UseCase<
  Query,
  ReadonlyMap<string, Temporal.Instant>,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.driver-referral-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  /** When each referred driver's referral started; a driver not referred is left out. */
  async startsOf(
    context: CallContext,
    courierIds: readonly string[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>> {
    const result = await this.execute(context, { courierIds });
    if (!result.ok) throw new Error(`agents system read refused: ${result.error.code}`);
    return result.value;
  }

  protected async handle(
    context: CallContext,
    input: Query,
  ): Promise<Result<ReadonlyMap<string, Temporal.Instant>, AgentsFailure>> {
    if (context.actor.kind !== 'system') {
      return err(ACCESS_DENIED);
    }
    const ids = [...new Set(input.courierIds)].slice(0, MAX_REFERRAL_FACTS);
    const { referrals, unitOfWork } = this.deps;
    return unitOfWork.run(
      context.market,
      async () => {
        const starts = new Map<string, Temporal.Instant>();
        for (const courierId of ids) {
          const list = await referrals.ofCourier(context.market, courierId);
          const first = list[0];
          if (first === undefined || list.some((item) => item.endReason === 'ended')) continue;
          starts.set(courierId, first.startsAt);
        }
        return ok<ReadonlyMap<string, Temporal.Instant>>(starts);
      },
      { readOnly: true },
    );
  }
}

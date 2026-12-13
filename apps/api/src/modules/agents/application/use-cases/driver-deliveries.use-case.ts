import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { commissionOf, type CommissionLine } from '../../domain/commission';
import { driverQualified } from '../../domain/events';
import { rateAt, sortedHistory } from '../../domain/rates';
import { countDelivery, referralAt } from '../../domain/referral';
import type { AgentsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type AgentsFailure } from '../failure';

export interface DeliveredInput {
  /** The delivered delivery; null for another status change, which is only acknowledged. */
  readonly deliveryId: string | null;
  /** The event delivery of the subscriber that calls: the unit then records it once. */
  readonly event?: EventDelivery;
}

/** What counting one delivered delivery did. */
export interface DeliveryCounted {
  /** `none`: no referral covered it, or nothing to count (an employee, or seen before). */
  readonly outcome: 'none' | 'counted' | 'qualified' | 'earned';
  readonly line: CommissionLine | null;
}

/** Payouts has not recorded the delivery yet: the subscriber throws and the bus retries. */
export const EARNING_PENDING: AgentsFailure = Object.freeze({
  code: 'agents.earning-pending',
  message: 'Payouts has not recorded this delivery yet',
});

/**
 * Counts a delivered delivery for the agent who recruited its driver (called by the subscriber
 * of delivery's DELIVERED status change). The driver's pay for it comes from payouts; until
 * payouts has recorded it the call is refused and retried. Only a contractor's paid delivery
 * counts. In one unit: the delivery is stored once per id (a replay changes nothing), the
 * driver's referral counts it, the qualifying delivery opens the commission window (event
 * `agents.driver-qualified.v1`), and a delivery inside the window makes a commission line at
 * the agent's rate then. Rule `system`.
 */
export class RecordDriverDelivery extends UseCase<DeliveredInput, DeliveryCounted, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.record-driver-delivery',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RecordDriverDelivery');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveredInput,
  ): Promise<Result<DeliveryCounted, AgentsFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const deps = this.deps;
    const { market } = context;
    const none: DeliveryCounted = { outcome: 'none', line: null };
    const deliveryId = input.deliveryId;
    const paid = deliveryId === null ? null : await deps.earnings.earningOf(context, deliveryId);
    if (paid?.status === 'pending') return err(EARNING_PENDING);
    const settings = deps.settings.get(market.marketId);

    // Every event runs a unit, even when nothing counts: `runOnce` settles it in the inbox.
    const work = async (): Promise<Result<DeliveryCounted, AgentsFailure>> => {
      if (deliveryId === null || paid === null || paid.status !== 'paid') return ok(none);
      const earning = paid.earning;
      if (earning.amount <= 0n) return ok(none);
      await deps.referrals.markDelivered(market, paid.courierId, paid.occurredAt);
      const referral = referralAt(
        await deps.referrals.ofCourier(market, paid.courierId),
        paid.occurredAt,
      );
      if (referral === null) return ok(none);
      const now = deps.clock.now();
      const stored = await deps.commissions.addDelivery(
        market,
        {
          deliveryId,
          courierId: paid.courierId,
          earning,
          occurredAt: paid.occurredAt,
        },
        { referralId: referral.id, recordedAt: now },
      );
      if (!stored) return ok(none);
      const counted = countDelivery(referral, paid.occurredAt, {
        commissionMonths: settings.commissionMonths,
        timeZone: settings.timeZone,
      });
      await deps.referrals.save(market, counted.referral, referral.version);
      if (referral.qualifiedAt === null && counted.referral.qualifiedAt !== null) {
        await deps.outbox.append(context, [
          driverQualified.record({
            aggregateId: referral.id,
            aggregateVersion: counted.referral.version,
            occurredAt: now,
            payload: {
              referralId: referral.id,
              agentId: referral.agentId,
              commissionEndsAt: counted.referral.commissionEndsAt!,
            },
          }),
        ]);
        return ok({ outcome: 'qualified', line: null });
      }
      if (!counted.earns) return ok({ outcome: 'counted', line: null });
      const history = sortedHistory(
        (await deps.agents.ratesOf(market, [referral.agentId])).get(referral.agentId) ?? [],
      );
      // An agent has a rate from joining on, and a referral starts after that: no rate here is a
      // broken invariant, so the event fails rather than pay at a guessed rate.
      const rate = rateAt(history, paid.occurredAt);
      if (rate === null) throw new Error('RecordDriverDelivery: no agent rate at the delivery');
      const line: CommissionLine = {
        id: deps.ids.next<'CommissionLine'>(),
        deliveryId,
        agentId: referral.agentId,
        referralId: referral.id,
        courierId: paid.courierId,
        driverEarning: earning,
        rateBps: rate.rateBps,
        commission: commissionOf(earning, rate.rateBps),
        occurredAt: paid.occurredAt,
        recordedAt: now,
        statementId: null,
      };
      await deps.commissions.addLine(market, line);
      return ok({ outcome: 'earned', line });
    };

    const result = await refusingBrokenRules(async () => {
      if (input.event === undefined) return deps.unitOfWork.run(market, work);
      const once = await deps.unitOfWork.runOnce(market, input.event, work);
      if (!once.ok) return once;
      return ok(once.value.handled ? once.value.value : none);
    });
    if (result.ok && result.value.outcome !== 'none') {
      this.#logger.log({
        msg: 'agents.driver-delivery',
        outcome: result.value.outcome,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return result;
  }
}

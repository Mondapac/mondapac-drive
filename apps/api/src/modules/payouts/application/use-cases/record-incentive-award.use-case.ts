import {
  err,
  money,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { adjustmentEntry } from '../../domain/ledger';
import { payTaxOn } from '../../domain/tax';
import { isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  refusingBrokenRules,
  unknownCourier,
  type PayoutsFailure,
} from '../failure';
import { MAX_ADJUSTMENT_MINOR } from './record-adjustment.use-case';

export interface IncentiveAwardInput {
  readonly awardId: string;
  /** The courier's identity account id. */
  readonly courierId: string;
  /** Minor units of the Market's settlement currency, more than zero. */
  readonly amountMinor: number;
  /** When incentives granted it. */
  readonly grantedAt: Temporal.Instant;
  /** The event delivery of the subscriber that calls: the unit then records it once. */
  readonly event: EventDelivery;
}

/**
 * Credits an incentive award (handoff 98, `incentives.award-granted.v1`) to the courier's
 * balance once: a `bonus` adjustment keyed `incentive:<awardId>`, with the tax a service
 * payment carries, paid by the next payout run or a cash-out like any other credit. A repeated
 * event changes nothing. Rule `system`.
 */
export class RecordIncentiveAward extends UseCase<IncentiveAwardInput, void, PayoutsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.record-incentive-award',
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
    input: IncentiveAwardInput,
  ): Promise<Result<void, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { ledger, payees, unitOfWork, clock, ids } = this.deps;
    if (
      !Number.isSafeInteger(input.amountMinor) ||
      input.amountMinor <= 0 ||
      BigInt(input.amountMinor) > MAX_ADJUSTMENT_MINOR
    ) {
      return err({ code: 'validation.failed', message: 'An award is a positive amount' });
    }
    const settings = this.deps.settings.get(market.marketId);
    const payee = (await payees.payees(context, [input.courierId])).get(input.courierId);
    if (payee === undefined) return err(unknownCourier(input.courierId));
    return refusingBrokenRules(async () => {
      const amount = money(BigInt(input.amountMinor), settings.currency);
      const entry = adjustmentEntry({
        id: ids.next<'LedgerEntry'>(),
        courierId: input.courierId,
        key: `incentive:${input.awardId}`,
        amount,
        tax: payTaxOn(settings, payee, 'service', amount),
        reason: 'bonus',
        occurredAt: input.grantedAt,
        recordedAt: clock.now(),
      });
      const once = await unitOfWork.runOnce(market, input.event, async () => {
        if ((await ledger.append(market, [entry])) === 1) return ok<void>(undefined);
        // The reference was taken: only this award itself may hold it (Hassan M1). Anything
        // else fails loudly, so the event is retried and dead-lettered, never marked done.
        const existing = await ledger.findByReference(market, entry.reference);
        if (
          existing === undefined ||
          existing.courierId !== entry.courierId ||
          existing.amount.amount !== entry.amount.amount ||
          existing.amount.currency !== entry.amount.currency
        ) {
          return err({
            code: 'payouts.key-reused',
            message: 'Another ledger entry holds this incentive award reference',
          });
        }
        return ok<void>(undefined);
      });
      return once.ok ? ok<void>(undefined) : once;
    });
  }
}

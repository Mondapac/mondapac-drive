import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { DeliveryForBilling } from '../../../delivery';
import {
  cancellationFee,
  creditLine,
  deliveryFee,
  type FeeKind,
  type FeeLine,
} from '../../domain/fee-lines';
import { feeLineRecordedEvent } from '../../domain/events';
import { isSystem } from '../callers';
import type { BillingDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  refusingBrokenRules,
  unknownDelivery,
  type BillingFailure,
} from '../failure';

// The three subscribers' use cases of billing (package 67): each turns one delivery event into
// at most one fee line, in the unit that records the event in the inbox, so a repeated delivery
// of the event changes nothing. The delivery's fee is read from delivery's system read before
// the unit opens. Rule `system`.

/**
 * A credit request arrived before the fee line it credits. Not a refusal: it is thrown out of
 * the unit (nothing is recorded, not even the inbox row) so the event is retried later.
 */
export class FeeNotBilledYet extends Error {
  constructor(readonly deliveryId: string) {
    super(`Delivery ${deliveryId} has no fee line yet; the credit is retried later`);
    this.name = 'FeeNotBilledYet';
  }
}

/** What a subscriber hands its use case: the event delivery and the event's own facts. */
interface EventInput {
  readonly event: EventDelivery;
  /** The event's id: the source of the line it makes (credits use their request id). */
  readonly eventId: string;
  readonly occurredAt: Temporal.Instant;
  readonly deliveryId: string;
}

export interface RecordedLine {
  /** False when the event made no line: not billable, already billed, or nothing to bill. */
  readonly recorded: boolean;
  readonly line?: FeeLine;
}

/** The line of a delivery with its fee, for the kind and the source. */
function lineOf(
  deps: BillingDependencies,
  kind: FeeKind,
  sourceId: string,
  occurredAt: Temporal.Instant,
  delivery: DeliveryForBilling,
  deliveryId: string,
  money: { amount: bigint; tax: bigint; capped?: boolean },
): FeeLine {
  return {
    id: deps.ids.next<'FeeLine'>(),
    merchantId: delivery.merchantId,
    deliveryId,
    kind,
    sourceId,
    amount: money.amount,
    tax: money.tax,
    currency: delivery.total.currency,
    checkoutFee: kind === 'delivery-fee' ? (delivery.checkoutFee?.amount ?? null) : null,
    deliveryNumber: delivery.number,
    externalReference: delivery.externalReference,
    sellerName: delivery.sellerName,
    occurredAt,
    statementId: null,
    capped: money.capped ?? false,
    createdAt: deps.clock.now(),
  };
}

/**
 * Runs `work` once for the event: reads the delivery's fee first (when `billable`), then opens
 * the unit that records the event and `work`'s line. An event that bills nothing is still
 * recorded (acknowledged), so it is settled instead of retried and dead-lettered.
 */
async function recordOnce(
  deps: BillingDependencies,
  context: CallContext,
  input: EventInput,
  billable: boolean,
  work: (delivery: DeliveryForBilling) => Promise<FeeLine | undefined>,
  /** Lines that follow the main one in the same unit, only when it was recorded (a waiting fee). */
  extras: (delivery: DeliveryForBilling, line: FeeLine) => readonly FeeLine[] = () => [],
): Promise<Result<RecordedLine, BillingFailure>> {
  const { market } = context;
  const delivery = billable ? await deps.deliveries.feeOf(context, input.deliveryId) : undefined;
  if (billable && delivery === undefined) return err(unknownDelivery(input.deliveryId));
  return refusingBrokenRules(async () => {
    const once = await deps.unitOfWork.runOnce(
      market,
      input.event,
      async (): Promise<Result<RecordedLine, BillingFailure>> => {
        if (delivery === undefined) return ok({ recorded: false });
        const line = await work(delivery);
        if (line === undefined) return ok({ recorded: false });
        // The dedup keys refuse a second fee or cancellation of a delivery, and a repeated source.
        if (!(await deps.lines.insert(market, line))) return ok({ recorded: false });
        const recorded = [line];
        for (const extra of extras(delivery, line)) {
          // A refused extra line (a waiting fee) would be lost revenue with no trace: fail the
          // unit instead, so the fee line rolls back too and the event is retried and seen.
          if (!(await deps.lines.insert(market, extra))) {
            throw new Error(`billing: the ${extra.kind} line of a recorded fee was refused`);
          }
          recorded.push(extra);
        }
        // Package 109: every line is announced in the unit that records it, so the merchant
        // learns each cost from Drive (it computes none itself) and none is ever missed.
        await deps.outbox.append(context, recorded.map(feeLineRecordedEvent));
        return ok({ recorded: true, line });
      },
    );
    if (!once.ok) return once;
    return ok(once.value.handled ? once.value.value : { recorded: false });
  });
}

export interface DeliveryStatusInput extends EventInput {
  /** The status code the delivery reached (`delivered`, `returned`, ...). */
  readonly status: string;
}

/** The statuses that bill the booked fee: the parcel arrived, or came back to the merchant. */
const BILLED_STATUSES: readonly string[] = ['delivered', 'returned'];

/**
 * A delivery that is delivered or returned bills its booked fee (total and tax of the quote),
 * once per delivery. Every other status change is acknowledged and bills nothing.
 */
export class RecordDeliveryFee extends UseCase<DeliveryStatusInput, RecordedLine, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.record-delivery-fee',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryStatusInput,
  ): Promise<Result<RecordedLine, BillingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    return recordOnce(
      this.deps,
      context,
      input,
      BILLED_STATUSES.includes(input.status),
      (delivery) =>
        Promise.resolve(
          lineOf(
            this.deps,
            'delivery-fee',
            input.eventId,
            input.occurredAt,
            delivery,
            input.deliveryId,
            deliveryFee({
              total: delivery.total.amount,
              tax: delivery.tax.amount,
              currency: delivery.total.currency,
            }),
          ),
        ),
      // The waiting the merchant pays (owner decision 2026-12-16), a line of its own beside the
      // fee, from the same event: recorded once with it.
      (delivery) =>
        delivery.waitingCharge === null
          ? []
          : [
              lineOf(
                this.deps,
                'waiting-fee',
                input.eventId,
                input.occurredAt,
                delivery,
                input.deliveryId,
                {
                  amount: delivery.waitingCharge.total.amount,
                  tax: delivery.waitingCharge.tax.amount,
                },
              ),
            ],
    );
  }
}

export interface DeliveryCancelledInput extends EventInput {
  /** The status code the delivery was cancelled from. */
  readonly previousStatus: string;
}

/**
 * A cancelled delivery bills the Market's share of its fee for the status it was cancelled
 * from (config `billing.cancellationFeeBps`; a status not listed costs nothing), once per delivery.
 */
export class RecordCancellationFee extends UseCase<
  DeliveryCancelledInput,
  RecordedLine,
  BillingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.record-cancellation-fee',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryCancelledInput,
  ): Promise<Result<RecordedLine, BillingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const settings = this.deps.settings.get(context.market.marketId);
    // A cancellation that costs nothing is acknowledged without reading the delivery.
    const billable = (settings.cancellationFeeBps[input.previousStatus] ?? 0) > 0;
    return recordOnce(this.deps, context, input, billable, (delivery) => {
      const fee = cancellationFee(settings, input.previousStatus, {
        total: delivery.total.amount,
        tax: delivery.tax.amount,
        currency: delivery.total.currency,
      });
      return Promise.resolve(
        fee === undefined
          ? undefined
          : lineOf(
              this.deps,
              'cancellation-fee',
              input.eventId,
              input.occurredAt,
              delivery,
              input.deliveryId,
              fee,
            ),
      );
    });
  }
}

export interface CreditRequestedInput extends EventInput {
  /** The credit request's id: the line's source, so a request is billed once. */
  readonly requestId: string;
  /** Minor units of the delivery's currency, as the admin asked. */
  readonly amount: bigint;
}

/**
 * A credit request becomes a negative line: the amount asked, never more than the fee lines
 * the delivery was billed (delivery fee, cancellation fee) still leave after its earlier credits (a cut-down credit is marked `capped`; one that is
 * cut to nothing records no line but is still handled). Deduplicated by the request id.
 */
export class RecordCredit extends UseCase<CreditRequestedInput, RecordedLine, BillingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'billing.record-credit',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BillingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreditRequestedInput,
  ): Promise<Result<RecordedLine, BillingFailure>> {
    if (!isSystem(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return recordOnce(this.deps, context, input, true, async (delivery) => {
      // A credit is capped at what the delivery was billed (its delivery fee or cancellation
      // fee), not at the quote: a delivery that was never billed has nothing to credit.
      const billed = await this.deps.lines.billedFor(market, input.deliveryId);
      // The fee line comes from another event of the same delivery that may not be processed
      // yet: refuse this one (nothing is recorded), so the inbox retries it later.
      if (billed.lines === 0) throw new FeeNotBilledYet(input.deliveryId);
      const before = await this.deps.lines.creditedFor(market, input.deliveryId);
      const credit = creditLine(
        input.amount,
        { total: billed.amount, tax: billed.tax, currency: delivery.total.currency },
        before,
      );
      return credit === undefined
        ? undefined
        : lineOf(
            this.deps,
            'credit',
            input.requestId,
            input.occurredAt,
            delivery,
            input.deliveryId,
            credit,
          );
    });
  }
}

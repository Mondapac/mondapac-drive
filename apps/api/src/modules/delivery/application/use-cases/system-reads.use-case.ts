import { err, money, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  GeoPoint,
  Id,
  Money,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { DeliveryState } from '../../domain/delivery';
import { isFinal, type DeliveryStatus } from '../../domain/delivery-status';
import { FAILURE_REASONS, type FailureReason } from '../../domain/admin-operations';
import type { Temperature } from '../../domain/parcel';
import { proofSummaryOf, type ProofSummary } from '../../domain/proof-summary';
import { offerNotBefore } from '../../domain/sellers-sla';
import type { ReadySignalRepository } from '../ready-ports';
import { waitingCharge } from '../../domain/pricing';
import type { DeliveryMode } from '../../domain/schedule';
import type { VehicleType } from '../../domain/vehicle';
import { waitingSecondsOf, type WaitingSeconds } from '../../domain/waiting-time';
import type { DeliveryAccessDependencies } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { RecipientPins } from '../ports';
import type { DeliveryRef } from './merchant-deliveries.use-case';

// The reads other modules make of one delivery, in process and in the system context only
// (handoff 20): rule `system`, so no route can reach them, and the gate refuses any other actor.

const SYSTEM_ONLY: DeliveryFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

/** A stop as dispatch shows it to a courier: no contact name or phone. */
export interface DispatchStop {
  readonly address: string;
  /** The geocoder's suburb; null when the stop was booked with a point or none was named. */
  readonly suburb: string | null;
  readonly postcode: string;
  readonly point: GeoPoint;
}

/** What dispatch needs to open a job and offer it. */
export interface DeliveryForDispatch {
  readonly status: DeliveryStatus;
  readonly serviceAreaCode: string;
  readonly pickup: DispatchStop;
  readonly dropoff: DispatchStop;
  readonly distanceMetres: number;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
  readonly vehicle: VehicleType;
  readonly window: { readonly start: Temporal.Instant; readonly end: Temporal.Instant } | undefined;
  /**
   * Whole seconds spent at the pickup and the drop-off so far (an open stay counts up to the
   * read): 0 until the courier reaches a stop.
   */
  readonly waitingSeconds: WaitingSeconds;
  /**
   * Package 101: while ready gating is on, the earliest instant an on-demand delivery's offers
   * may go out (its ready time less the offer lead); absent means at once.
   */
  readonly offerNotBefore?: Temporal.Instant;
}

/** The merchant's reference of a delivery, for its webhook: nothing about the recipient. */
export interface DeliveryReference {
  readonly merchantId: string;
  /** The merchant's own reference (the marketplace's sub-order id). */
  readonly externalReference: string;
  /**
   * What the recipient is shown (SMS, tracking page): the booking's `displayReference`, else
   * `externalReference` (package 109).
   */
  readonly shownReference: string;
  /** How the delivery was proved, once delivered (package 109); null before. */
  readonly proof: ProofSummary | null;
}

/** What notifications needs to tell the recipient and the merchant. */
export interface DeliveryForNotification {
  readonly merchantId: string;
  /** The merchant's own reference (the marketplace's sub-order id), for its webhook. */
  readonly externalReference: string;
  readonly dropoffPhone: string;
  /**
   * The recipient's proof-of-delivery PIN, to text to the recipient; null once the delivery has
   * ended (delivered, returned or cancelled). Never written to an event or a log.
   */
  readonly recipientPin: string | null;
  /**
   * The recipient's language tag from the booking (`dropoff.language`, canonical case), or null
   * when the booking named none: the SMS is then in the Market's language.
   */
  readonly recipientLanguage: string | null;
}

function dispatchStop(stop: DeliveryState['pickup']): DispatchStop {
  return {
    address: stop.address,
    suburb: stop.suburb ?? null,
    postcode: stop.postcode,
    point: stop.point,
  };
}

/** One delivery read in a read-only unit, or undefined. */
async function find(
  deps: DeliveryAccessDependencies,
  context: CallContext,
  deliveryId: Id<'Delivery'>,
): Promise<DeliveryState | undefined> {
  const found = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.deliveries.findById(context.market, deliveryId)),
    { readOnly: true },
  );
  return found.ok ? found.value : undefined;
}

/** Throws on a refusal: a caller outside the system context is a programming error. */
function unwrap<T>(result: Result<T, { readonly code: string }>): T {
  if (!result.ok) throw new Error(`delivery system read refused: ${result.error.code}`);
  return result.value;
}

/** Dispatch's read of a delivery (rule `system`). */
export class DeliveryDispatchView extends UseCase<
  DeliveryRef,
  DeliveryForDispatch | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-dispatch',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies & {
      /** The order-ready facts (package 101); without them no offer is held back. */
      readonly readySignals?: ReadySignalRepository;
    },
  ) {
    super(gate);
  }

  /** The delivery as dispatch needs it, or undefined when the Market has no such delivery. */
  async forDispatch(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForDispatch | undefined> {
    return unwrap(await this.execute(context, { deliveryId }));
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForDispatch | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(SYSTEM_ONLY);
    const { market } = context;
    const { readySignals } = this.deps;
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          delivery: await this.deps.deliveries.findById(market, input.deliveryId),
          ready: await readySignals?.find(market, input.deliveryId),
        }),
      { readOnly: true },
    );
    const delivery = read.ok ? read.value.delivery : undefined;
    if (delivery === undefined) return ok(undefined);
    const now = this.deps.clock.now();
    const ready = read.ok ? read.value.ready : undefined;
    const notBefore =
      ready === undefined
        ? undefined
        : offerNotBefore(
            ready,
            delivery.mode,
            this.deps.markets.get(market.marketId).sellers.sla,
            now,
          );
    return ok({
      ...(notBefore === undefined ? {} : { offerNotBefore: notBefore }),
      status: delivery.status,
      serviceAreaCode: delivery.serviceAreaCode,
      pickup: dispatchStop(delivery.pickup),
      dropoff: dispatchStop(delivery.dropoff),
      distanceMetres: delivery.quote.distanceMetres,
      weightGrams: delivery.parcel.weightGrams,
      volumeLitres: delivery.parcel.volumeLitres,
      temperature: delivery.parcel.temperature,
      vehicle: delivery.quote.vehicle,
      window: delivery.window,
      waitingSeconds: waitingSecondsOf(delivery.history, now),
    });
  }
}

export interface DeliveryRecipientsDependencies extends DeliveryAccessDependencies {
  readonly pins: RecipientPins;
}

/** Notifications' read of a delivery's recipient and merchant reference (rule `system`). */
export class DeliveryRecipients extends UseCase<
  DeliveryRef,
  DeliveryForNotification | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-recipients',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryRecipientsDependencies,
  ) {
    super(gate);
  }

  /** The recipient's phone and PIN and the merchant's reference, or undefined when unknown. */
  async forNotification(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForNotification | undefined> {
    return unwrap(await this.execute(context, { deliveryId }));
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForNotification | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(SYSTEM_ONLY);
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const found = await this.deps.deliveries.findById(market, input.deliveryId);
        return ok(
          found === undefined
            ? undefined
            : {
                delivery: found,
                language: await this.deps.deliveries.recipientLanguageOf(market, found.id),
              },
        );
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === undefined) return ok(undefined);
    const { delivery, language } = read.value;
    return ok({
      merchantId: delivery.merchantId,
      externalReference: delivery.externalReference,
      recipientLanguage: language,
      dropoffPhone: delivery.dropoff.contactPhone,
      recipientPin: isFinal(delivery.status)
        ? null
        : this.deps.pins.pinFor(
            context.market,
            delivery.id,
            this.deps.markets.get(context.market.marketId).proofOfDelivery.pinLength,
          ),
    });
  }
}

/**
 * Notifications' read of a delivery's merchant reference only (rule `system`): what a webhook to
 * the merchant needs, without the recipient's phone or PIN, so the PIN is derived only for the
 * SMS that carries it (Hassan, 25b).
 */
export class DeliveryReferences extends UseCase<
  DeliveryRef,
  DeliveryReference | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-reference',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  /** The merchant and its reference, or undefined when the Market has no such delivery. */
  async referenceFor(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryReference | undefined> {
    return unwrap(await this.execute(context, { deliveryId }));
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryReference | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(SYSTEM_ONLY);
    const delivery = await find(this.deps, context, input.deliveryId);
    if (delivery === undefined) return ok(undefined);
    return ok({
      merchantId: delivery.merchantId,
      externalReference: delivery.externalReference,
      shownReference: delivery.displayReference ?? delivery.externalReference,
      proof: proofSummaryOf(delivery),
    });
  }
}

/**
 * A delivery as reporting keeps it (package 71): the facts its figures need and nothing about
 * the recipient. The seller is the pickup's contact name (a marketplace shop); the drop-off is
 * its suburb only. A failure reason is one of the dispatcher's codes, or `courier-reported` for
 * the courier app's free text, which never leaves delivery.
 */
export interface DeliveryForReport {
  readonly version: number;
  readonly number: number | null;
  readonly merchantId: string;
  readonly sellerName: string;
  readonly serviceAreaCode: string;
  readonly dropoffSuburb: string | null;
  readonly mode: DeliveryMode;
  readonly temperature: Temperature;
  readonly vehicle: VehicleType;
  readonly bookedAt: Temporal.Instant;
  readonly windowEnd: Temporal.Instant | null;
  readonly status: DeliveryStatus;
  /** The identity account id of the courier who carries it now, or carried it last. */
  readonly courierId: string | null;
  /** The last time of each step; a re-opened dispatch or a re-attempt counts from its last. */
  readonly dispatchOpenedAt: Temporal.Instant | null;
  readonly assignedAt: Temporal.Instant | null;
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  readonly failedAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly failureReason: FailureReason | 'courier-reported' | null;
  readonly coldBreach: boolean;
  /** What the merchant pays, tax included, in minor units of `currency`. */
  readonly feeMinor: number;
  readonly currency: string;
}

/** The dispatcher's code of a failure, or `courier-reported` for any other text. */
export function failureReasonOf(reason: string | undefined): FailureReason | 'courier-reported' {
  const code = reason?.split(':')[0]?.trim();
  return (FAILURE_REASONS as readonly string[]).includes(code ?? '')
    ? (code as FailureReason)
    : 'courier-reported';
}

/** Reporting's read of a delivery (rule `system`), called by reporting's event subscribers. */
export class DeliveryReportView extends UseCase<
  DeliveryRef,
  DeliveryForReport | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-report',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  /** The delivery's report facts, or undefined when the Market has no such delivery. */
  async forReport(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForReport | undefined> {
    return unwrap(await this.execute(context, { deliveryId }));
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForReport | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(SYSTEM_ONLY);
    const delivery = await find(this.deps, context, input.deliveryId);
    if (delivery === undefined) return ok(undefined);
    return ok(reportFacts(delivery));
  }
}

/** The report facts of a stored delivery. */
export function reportFacts(delivery: DeliveryState): DeliveryForReport {
  const last = (type: string) => delivery.history.filter((entry) => entry.type === type).at(-1);
  const at = (type: string) => last(type)?.at ?? null;
  const failed = last('delivery_failed');
  return {
    version: delivery.version,
    number: delivery.number ?? null,
    merchantId: delivery.merchantId,
    sellerName: delivery.pickup.contactName,
    serviceAreaCode: delivery.serviceAreaCode,
    dropoffSuburb: delivery.dropoff.suburb ?? null,
    mode: delivery.mode,
    temperature: delivery.parcel.temperature,
    vehicle: delivery.quote.vehicle,
    bookedAt: delivery.createdAt,
    windowEnd: delivery.window?.end ?? null,
    status: delivery.status,
    courierId: delivery.courierId ?? last('courier_assigned')?.courierId ?? null,
    dispatchOpenedAt: at('dispatch_opened'),
    assignedAt: at('courier_assigned'),
    pickedUpAt: at('picked_up'),
    deliveredAt: at('delivered'),
    failedAt: failed?.at ?? null,
    cancelledAt: at('cancelled'),
    failureReason: failed === undefined ? null : failureReasonOf(failed.reason),
    coldBreach: delivery.exception === 'cold-chain-breach',
    feeMinor: Number(delivery.quote.total.amount),
    currency: delivery.quote.total.currency,
  };
}

/** What billing settles a delivery from: its booked fee, never the recipient or the courier. */
export interface DeliveryForBilling {
  readonly merchantId: string;
  /** The merchant's own reference (the marketplace's sub-order id). */
  readonly externalReference: string;
  /** The delivery's readable number in its Market; null before the store gave one. */
  readonly number: number | null;
  /** The seller: the pickup contact's name, trimmed, for display. */
  readonly sellerName: string;
  readonly status: DeliveryStatus;
  /** The booked quote's total and the tax inside it, in the delivery's currency. */
  readonly total: Money;
  readonly tax: Money;
  /** What the marketplace charged its customer for delivery at checkout, when it reported it. */
  readonly checkoutFee: Money | null;
  readonly createdAt: Temporal.Instant;
  /**
   * What the courier's waiting at the stops costs the merchant (config
   * `delivery.rateCard.waiting` in force when the delivery ended), once the delivery is final;
   * null when nothing is charged or it is still under way.
   */
  readonly waitingCharge: {
    readonly minutes: number;
    readonly total: Money;
    readonly tax: Money;
  } | null;
}

/** Billing's read of a delivery's fee (rule `system`, package 67). */
export class DeliveryBillingView extends UseCase<
  DeliveryRef,
  DeliveryForBilling | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-billing',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  /** The delivery's booked fee and references, or undefined when the Market has no such delivery. */
  async feeOf(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForBilling | undefined> {
    return unwrap(await this.execute(context, { deliveryId }));
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForBilling | undefined, DeliveryFailure>> {
    if (context.actor.kind !== 'system') return err(SYSTEM_ONLY);
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const delivery = await this.deps.deliveries.findById(market, input.deliveryId);
        if (delivery === undefined) return ok(undefined);
        const checkoutFee = await this.deps.deliveries.checkoutFeeOf(market, delivery.id);
        return ok({ delivery, checkoutFee });
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === undefined) return ok(undefined);
    const { delivery, checkoutFee } = read.value;
    let charge: DeliveryForBilling['waitingCharge'] = null;
    if (isFinal(delivery.status)) {
      // The waiting is counted up to the last step, and charged at the rates in force when the
      // delivery was booked (a rate change during the trip does not reach it).
      const endedAt = delivery.history.at(-1)?.at ?? delivery.createdAt;
      const settings = this.deps.markets.get(market.marketId, delivery.createdAt);
      const waited = waitingSecondsOf(delivery.history, endedAt);
      charge =
        waitingCharge(settings, settings.rateCard.waiting, {
          pickupSeconds: waited.pickup,
          dropoffSeconds: waited.dropoff,
        }) ?? null;
    }
    return ok({
      merchantId: delivery.merchantId,
      externalReference: delivery.externalReference,
      number: delivery.number ?? null,
      sellerName: delivery.pickup.contactName.trim(),
      status: delivery.status,
      total: delivery.quote.total,
      tax: delivery.quote.tax,
      checkoutFee: checkoutFee === null ? null : money(checkoutFee, delivery.quote.total.currency),
      createdAt: delivery.createdAt,
      waitingCharge: charge,
    });
  }
}

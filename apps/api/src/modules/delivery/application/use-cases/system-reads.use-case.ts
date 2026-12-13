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
import type { Temperature } from '../../domain/parcel';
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
}

/** The merchant's reference of a delivery, for its webhook: nothing about the recipient. */
export interface DeliveryReference {
  readonly merchantId: string;
  /** The merchant's own reference (the marketplace's sub-order id). */
  readonly externalReference: string;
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
    private readonly deps: DeliveryAccessDependencies,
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
    const delivery = await find(this.deps, context, input.deliveryId);
    if (delivery === undefined) return ok(undefined);
    return ok({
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
      waitingSeconds: waitingSecondsOf(delivery.history, this.deps.clock.now()),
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
    const delivery = await find(this.deps, context, input.deliveryId);
    if (delivery === undefined) return ok(undefined);
    return ok({
      merchantId: delivery.merchantId,
      externalReference: delivery.externalReference,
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
    return ok({ merchantId: delivery.merchantId, externalReference: delivery.externalReference });
  }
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
    });
  }
}

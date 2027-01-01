import { addMoney, money, scaleMoney, type Id, type Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryState } from './delivery';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings } from './market-settings';
import type { DeliveryQuote } from './pricing';
import type { DeliveryMode } from './schedule';

// Reverse pickups (package 102): a `return` booking carries a parcel from the customer back to
// the seller or a hub. It is a delivery like any other (its pickup is the customer, its drop-off
// the seller), with a return type from the Market's list and that type's fee on top of the fare.

/** One return type of the Market (config `delivery.returns.types.<code>`). */
export interface ReturnType {
  readonly enabled: boolean;
  /** Minor units of the Market's currency, stated the way the rate card states prices. */
  readonly fee: number;
}

/** Config `delivery.returns`. */
export interface ReturnsSettings {
  readonly enabled: boolean;
  readonly types: Readonly<Record<string, ReturnType>>;
  /** A return must be booked for a window (the customer is home), never on demand. */
  readonly scheduledOnly: boolean;
  /** A return of a delivery is booked at most this many days after it was delivered. */
  readonly maxDaysAfterDelivery: number;
}

export const NO_RETURNS: ReturnsSettings = Object.freeze({
  enabled: false,
  types: {},
  scheduledOnly: true,
  maxDaysAfterDelivery: 30,
});

export const DELIVERY_KINDS = ['delivery', 'return'] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

/** What a merchant asks for with a return booking. */
export interface ReturnRequest {
  readonly type: string;
  /** The merchant's return (RMA) reference, such as the marketplace's return id. */
  readonly rmaReference?: string;
  /** The outbound delivery the parcel came with, when Drive delivered it. */
  readonly originalDeliveryId?: Id<'Delivery'>;
}

/** The return part of a booking's terms, as stored. */
export interface ReturnTerms {
  readonly type: string;
  readonly rmaReference?: string;
  readonly originalDeliveryId?: Id<'Delivery'>;
  /** The fee added to the quote, minor units (0 when the type is free). */
  readonly fee: number;
}

/**
 * The checks of a return booking before it is priced: returns on, the type listed and on, a
 * window when the Market asks for one, and the original delivery (when named) the merchant's
 * own, delivered, and not too long ago.
 */
export function checkReturn(
  settings: ReturnsSettings,
  request: ReturnRequest,
  mode: DeliveryMode,
  original:
    Pick<DeliveryState, 'merchantId' | 'status' | 'history' | 'marketId'> | undefined | null,
  merchantId: string,
  now: Temporal.Instant,
): ReturnTerms {
  if (!settings.enabled) {
    throw new DeliveryDomainError('return.off', 'Returns are not taken in this Market');
  }
  const type = Object.hasOwn(settings.types, request.type) ? settings.types[request.type] : null;
  if (type === null || type === undefined || !type.enabled) {
    throw new DeliveryDomainError(
      'return.type-unknown',
      `Return type ${request.type} is not offered in this Market`,
    );
  }
  if (settings.scheduledOnly && mode !== 'scheduled') {
    throw new DeliveryDomainError(
      'return.window-required',
      'A return is booked for a window, when the customer is home',
    );
  }
  if (request.originalDeliveryId !== undefined) {
    // A delivery of another merchant answers like one that does not exist.
    if (original === undefined || original === null || original.merchantId !== merchantId) {
      throw new DeliveryDomainError(
        'return.original-not-found',
        'The original delivery was not found',
      );
    }
    if (original.status !== 'DELIVERED') {
      throw new DeliveryDomainError(
        'return.original-not-delivered',
        'Only a delivered parcel can be returned',
      );
    }
    const deliveredAt = [...original.history]
      .reverse()
      .find((entry) => entry.type === 'delivered')?.at;
    if (
      deliveredAt !== undefined &&
      now.since(deliveredAt).total('hours') > settings.maxDaysAfterDelivery * 24
    ) {
      throw new DeliveryDomainError(
        'return.too-late',
        `A return is booked within ${settings.maxDaysAfterDelivery} days of the delivery`,
      );
    }
  }
  return {
    type: request.type,
    ...(request.rmaReference === undefined ? {} : { rmaReference: request.rmaReference }),
    ...(request.originalDeliveryId === undefined
      ? {}
      : { originalDeliveryId: request.originalDeliveryId }),
    fee: type.fee,
  };
}

const BASIS_POINTS = 10_000n;

/**
 * The quote with the return fee on top, tax as the rate card states prices (like the waiting
 * charge): tax-inclusive fees add to the total and their share to the tax; tax-exclusive ones
 * add the fee plus its tax. A zero fee leaves the quote as it is.
 */
export function withReturnFee(
  quote: DeliveryQuote,
  fee: number,
  settings: Pick<MarketDeliverySettings, 'currency' | 'pricesIncludeTax' | 'taxRateBps'>,
): DeliveryQuote {
  if (fee <= 0) return quote;
  const price = money(BigInt(fee), settings.currency);
  const rateBps = BigInt(settings.taxRateBps);
  const tax = settings.pricesIncludeTax
    ? scaleMoney(price, rateBps, BASIS_POINTS + rateBps)
    : scaleMoney(price, rateBps, BASIS_POINTS);
  const total = settings.pricesIncludeTax ? price : addMoney(price, tax);
  return {
    ...quote,
    breakdown: { ...quote.breakdown, returnFee: price },
    total: addMoney(quote.total, total),
    tax: addMoney(quote.tax, tax),
  };
}

import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketBillingSettings } from './settings';

// The fee lines of the settlement ledger (package 67), as pure functions: what a delivery, a
// cancellation and a credit each cost, and how the tax inside a fee is split. Amounts are minor
// units (bigint) of the delivery's currency; a credit is negative.

/** `waiting-fee`: the courier's waiting at the stops, billed beside the delivery fee. */
export const FEE_KINDS = ['delivery-fee', 'cancellation-fee', 'credit', 'waiting-fee'] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

/** One line of the ledger as stored. `amount` and `tax` are signed; `tax` is inside `amount`. */
export interface FeeLine {
  readonly id: string;
  readonly merchantId: string;
  readonly deliveryId: string;
  readonly kind: FeeKind;
  /** The event id, or a credit's request id: with the Market and kind, the dedup key. */
  readonly sourceId: string;
  readonly amount: bigint;
  readonly tax: bigint;
  readonly currency: string;
  /** What the marketplace charged its customer (delivery-fee lines only); null: not reported. */
  readonly checkoutFee: bigint | null;
  readonly deliveryNumber: number | null;
  readonly externalReference: string;
  readonly sellerName: string;
  readonly occurredAt: Temporal.Instant;
  readonly statementId: string | null;
  /** A credit that was cut down to what the delivery's fee still allowed. */
  readonly capped: boolean;
  readonly createdAt: Temporal.Instant;
}

/** The booked quote of a delivery, as billing reads it: total and the tax inside it. */
export interface BookedFee {
  readonly total: bigint;
  readonly tax: bigint;
  readonly currency: string;
}

/**
 * `part` of `total`, in the same proportion for the `tax` inside it, rounded half up. Zero when
 * there is no total to take a part of. Operands are not negative.
 */
export function proportionalTax(tax: bigint, total: bigint, part: bigint): bigint {
  if (total <= 0n || part <= 0n) return 0n;
  return (tax * part * 2n + total) / (total * 2n);
}

/** A share of an amount in basis points, rounded half up. */
export function shareOf(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) * 2n + 10_000n) / 20_000n;
}

/** The amount and tax a delivery that arrived (or was returned) costs: the booked quote. */
export function deliveryFee(fee: BookedFee): { amount: bigint; tax: bigint } {
  return { amount: fee.total, tax: fee.tax };
}

/**
 * What a cancellation costs: the Market's share (`cancellationFeeBps`) of the booked fee for
 * the status the delivery was cancelled from, the tax in the same proportion. Undefined when the
 * Market lists no share for that status, the share is 0 or rounds to nothing.
 */
export function cancellationFee(
  settings: Pick<MarketBillingSettings, 'cancellationFeeBps'>,
  previousStatus: string,
  fee: BookedFee,
): { amount: bigint; tax: bigint } | undefined {
  const bps = settings.cancellationFeeBps[previousStatus];
  if (bps === undefined || bps <= 0) return undefined;
  const amount = shareOf(fee.total, bps);
  if (amount <= 0n) return undefined;
  return { amount, tax: proportionalTax(fee.tax, fee.total, amount) };
}

/**
 * A credit as it is booked: the requested amount, never more than the delivery's fee still
 * leaves after the credits already booked (`creditedBefore`, a positive sum). Negative amount
 * and tax; `capped` when the request was cut down; undefined when nothing is left to credit.
 */
export function creditLine(
  requested: bigint,
  fee: BookedFee,
  creditedBefore: bigint,
): { amount: bigint; tax: bigint; capped: boolean } | undefined {
  const left = fee.total - creditedBefore;
  const credited = requested < left ? requested : left;
  if (credited <= 0n) return undefined;
  return {
    amount: -credited,
    tax: -proportionalTax(fee.tax, fee.total, credited),
    capped: credited < requested,
  };
}

/**
 * A fee line as the merchant reads it (GET /billing/fee-lines and the
 * `delivery.fee-line-recorded` webhook, package 109): amounts as minor-unit decimal text (JSON
 * has no 64-bit integer), signed (a credit is negative), `tax` inside `amount`. No seller name,
 * number or statement: the merchant's own side only.
 */
export interface MerchantFeeLineBody {
  readonly id: string;
  readonly kind: FeeKind;
  readonly deliveryId: string;
  readonly externalReference: string;
  readonly amount: string;
  readonly tax: string;
  readonly currency: string;
  /** When the fact that made the line happened (delivered, cancelled, credit asked). */
  readonly occurredAt: string;
  /** When Drive recorded the line: the order of the listing. */
  readonly recordedAt: string;
  /** A credit cut down to what the delivery's charges still allowed. */
  readonly capped: boolean;
}

export function merchantFeeLineBody(line: FeeLine): MerchantFeeLineBody {
  return {
    id: line.id,
    kind: line.kind,
    deliveryId: line.deliveryId,
    externalReference: line.externalReference,
    amount: line.amount.toString(),
    tax: line.tax.toString(),
    currency: line.currency,
    occurredAt: line.occurredAt.toString(),
    recordedAt: line.createdAt.toString(),
    capped: line.capped,
  };
}

/** A delivery's charges so far as the merchant reads them: every line summed. */
export interface DeliveryTotalBody {
  readonly amount: string;
  readonly tax: string;
  readonly currency: string;
  readonly lines: number;
}

export function deliveryTotalBody(total: {
  readonly amount: bigint;
  readonly tax: bigint;
  readonly currency: string;
  readonly lines: number;
}): DeliveryTotalBody {
  return {
    amount: total.amount.toString(),
    tax: total.tax.toString(),
    currency: total.currency,
    lines: total.lines,
  };
}

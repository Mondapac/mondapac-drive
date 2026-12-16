// The quote preview of the rate card page: what a merchant would pay for one delivery with the
// values on the form, by the same rule as the API's pricing (delivery/domain/pricing.ts): base
// fee plus per km times the distance (lifted to the minimum fare), plus the cold-chain fee, less
// the scheduled discount (surcharges are on their own page and left out here);
// each scaling rounded half up in minor units; tax inside the price or on top, by the Market.

export interface PreviewRates {
  readonly baseFee: number;
  readonly perKm: number;
  readonly coldChainFee: number;
  readonly scheduledDiscountBps: number;
  /** The least base plus distance may be; 0 or absent is none. */
  readonly minimumFare?: number;
  readonly taxRateBps: number;
  readonly pricesIncludeTax: boolean;
}

export interface Preview {
  /** What the merchant pays, tax included. Minor units. */
  readonly total: bigint;
  /** The tax inside the total. */
  readonly tax: bigint;
  readonly discount: bigint;
}

/** `value * numerator / denominator`, rounded half up (non-negative values only). */
function scaled(value: bigint, numerator: bigint, denominator: bigint): bigint {
  const product = value * numerator;
  const quotient = product / denominator;
  return (product % denominator) * 2n >= denominator ? quotient + 1n : quotient;
}

export function previewQuote(
  rates: PreviewRates,
  distanceMetres: number,
  scheduled: boolean,
): Preview {
  const base = BigInt(rates.baseFee);
  const distance = scaled(BigInt(rates.perKm), BigInt(distanceMetres), 1000n);
  const floor = BigInt(rates.minimumFare ?? 0);
  const fare = base + distance < floor ? floor : base + distance;
  const before = fare + BigInt(rates.coldChainFee);
  const discount = scheduled ? scaled(before, BigInt(rates.scheduledDiscountBps), 10_000n) : 0n;
  const price = before - discount;
  const rate = BigInt(rates.taxRateBps);
  const tax = rates.pricesIncludeTax
    ? scaled(price, rate, 10_000n + rate)
    : scaled(price, rate, 10_000n);
  return { total: rates.pricesIncludeTax ? price : price + tax, tax, discount };
}

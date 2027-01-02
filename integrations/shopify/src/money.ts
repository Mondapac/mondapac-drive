// Money stays text: minor units as decimal strings, never a float.

const MINOR = /^(0|[1-9][0-9]{0,15})$/;

// ISO 4217 currencies without minor units; Shopify wants their value multiplied by 100.
const ZERO_DECIMAL = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV',
  'XAF', 'XOF', 'XPF',
]);

export interface Money {
  readonly amount: string;
  readonly currency: string;
}

/** Shopify's `total_price`: subunits as a decimal string. */
export function toShopifySubunits(money: Money): string {
  if (typeof money.amount !== 'string' || !MINOR.test(money.amount)) {
    throw new RangeError('Not a minor-units amount');
  }
  if (!ZERO_DECIMAL.has(money.currency) || money.amount === '0') return money.amount;
  return `${money.amount}00`;
}

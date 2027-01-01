import type { PaymentMethodRow } from './types.ts';

const BRANDS: Readonly<Record<string, string>> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  eftpos_au: 'eftpos',
};

/** "Visa ••••4242" or "Bank account ••••3456"; `bank` and `card` are the translated fallbacks. */
export function methodName(
  method: PaymentMethodRow,
  words: { readonly bank: string; readonly card: string },
): string {
  const name =
    method.kind === 'becs'
      ? words.bank
      : method.brand === null
        ? words.card
        : (BRANDS[method.brand.toLowerCase()] ?? method.brand);
  return method.last4 === null ? name : `${name} ••••${method.last4}`;
}

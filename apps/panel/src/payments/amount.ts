import { valueOf } from '../settings/units.ts';

/**
 * A typed amount in a currency as the API's minor units text ("12.50" in AUD is "1250"); null
 * when it is not an amount of that currency. Exact: the text is never read as a float.
 */
export function minorOf(text: string, currency: string): string | null {
  const value = valueOf('money', text, currency);
  return typeof value === 'number' ? String(value) : null;
}

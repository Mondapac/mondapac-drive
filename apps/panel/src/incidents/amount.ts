import { exponentOf } from '../ops/money.ts';

/**
 * Typed money ("12.50", "-3") as minor units text for the API ("1250", "-300"), never through a
 * float; null when it is not an amount of the currency (too many places, empty, zero).
 */
export function minorOf(text: string, currency: string, signed = false): string | null {
  const match = /^(-?)(\d{1,9})(?:\.(\d*))?$/u.exec(text.trim());
  if (match === null) return null;
  if (match[1] === '-' && !signed) return null;
  const places = exponentOf(currency);
  const fraction = match[3] ?? '';
  if (fraction.length > places) return null;
  const digits = `${match[2] as string}${fraction.padEnd(places, '0')}`.replace(/^0+/u, '');
  if (digits === '') return null;
  return `${match[1] as string}${digits}`;
}

/** Minor units text as a plain number for an input ("1250", AUD → "12.50"). */
export function majorText(minor: string, currency: string): string {
  const match = /^(-?)(\d+)$/u.exec(minor);
  if (match === null) return '';
  const places = exponentOf(currency);
  if (places === 0) return minor;
  const digits = (match[2] as string).padStart(places + 1, '0');
  return `${match[1] as string}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

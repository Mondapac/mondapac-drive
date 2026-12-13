import { csvCell, zonedTime } from '../deliveries/export-csv.ts';
import { exponentOf } from '../ops/money.ts';
import type { LineRow } from './types.ts';

/**
 * Minor units as a plain decimal in the currency's own digits ("1250" and AUD as "12.50", "-5"
 * and JPY as "-5"). Text in and out, never a float. Null when the amount is not an integer.
 */
export function minorToDecimal(amount: string, currency: string): string | null {
  const match = /^(-?)(\d{1,18})$/.exec(amount);
  if (match === null) return null;
  const exponent = exponentOf(currency);
  const digits = (match[2] as string).padStart(exponent + 1, '0');
  const body = exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
  return `${match[1] as string}${body}`;
}

/**
 * A money cell: quoted decimal text. It is not run through the formula guard, because a credit
 * is a real negative number and the text came from `minorToDecimal`, which only emits digits.
 */
function moneyCell(amount: string | null, currency: string): string {
  if (amount === null) return '""';
  const decimal = minorToDecimal(amount, currency);
  return decimal === null ? '""' : `"${decimal}"`;
}

export const STATEMENT_COLUMNS = [
  'delivery_number',
  'external_reference',
  'seller',
  'kind',
  'occurred_at',
  'net',
  'tax',
  'gross',
  'currency',
  'checkout_fee',
  'difference',
  'capped',
] as const;

/** The settlement CSV: one row per fee line, CRLF lines, a header first, times in the zone. */
export function statementCsv(lines: readonly LineRow[], zone: string): string {
  const rows = [STATEMENT_COLUMNS.map((column) => csvCell(column)).join(',')];
  for (const line of lines) {
    rows.push(
      [
        csvCell(line.deliveryNumber),
        csvCell(line.externalReference),
        csvCell(line.sellerName),
        csvCell(line.kind),
        csvCell(zonedTime(line.occurredAt, zone)),
        moneyCell(line.net, line.currency),
        moneyCell(line.tax, line.currency),
        moneyCell(line.amount, line.currency),
        csvCell(line.currency),
        moneyCell(line.checkoutFee, line.currency),
        moneyCell(line.difference, line.currency),
        csvCell(line.capped),
      ].join(','),
    );
  }
  return `${rows.join('\r\n')}\r\n`;
}

/** `settlement-<period>-<start>.csv`, with the parts kept to what a file name may hold. */
export function statementFileName(period: string, periodStart: string): string {
  const safe = (part: string) => part.replace(/[^a-z0-9-]/gi, '');
  return `settlement-${safe(period)}-${safe(periodStart)}.csv`;
}

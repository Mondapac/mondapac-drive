import { describe, expect, it } from 'vitest';
import { minorToDecimal, statementCsv, statementFileName } from './csv.ts';
import type { LineRow } from './types.ts';

const line = (over: Partial<LineRow> = {}): LineRow => ({
  id: 'l1',
  kind: 'delivery-fee',
  deliveryId: 'd1',
  deliveryNumber: 1042,
  externalReference: 'MKT-1',
  sellerName: 'Zaytoun Grocer',
  occurredAt: '2026-12-10T23:30:00.000Z',
  amount: '1250',
  tax: '114',
  net: '1136',
  currency: 'AUD',
  checkoutFee: '1250',
  difference: '0',
  capped: false,
  ...over,
});

describe('minorToDecimal', () => {
  it('uses the currency exponent', () => {
    expect(minorToDecimal('1250', 'AUD')).toBe('12.50');
    expect(minorToDecimal('5', 'AUD')).toBe('0.05');
    expect(minorToDecimal('-1250', 'AUD')).toBe('-12.50');
    expect(minorToDecimal('-500', 'JPY')).toBe('-500');
    expect(minorToDecimal('1234', 'KWD')).toBe('1.234');
    expect(minorToDecimal('0', 'AUD')).toBe('0.00');
  });

  it('refuses text that is not an integer', () => {
    expect(minorToDecimal('12.5', 'AUD')).toBeNull();
    expect(minorToDecimal('=1+1', 'AUD')).toBeNull();
    expect(minorToDecimal('', 'AUD')).toBeNull();
  });
});

describe('statementCsv', () => {
  it('writes a header and one row per line, times in the zone', () => {
    const csv = statementCsv([line()], 'Australia/Brisbane');
    const [header, row] = csv.trimEnd().split('\r\n');
    expect(header).toBe(
      '"delivery_number","external_reference","seller","kind","occurred_at","net","tax","gross","currency","checkout_fee","difference","capped"',
    );
    expect(row).toBe(
      '"1042","MKT-1","Zaytoun Grocer","delivery-fee","2026-12-11 09:30","11.36","1.14","12.50","AUD","12.50","0.00","false"',
    );
  });

  it('keeps a credit negative and leaves an unreported checkout fee blank', () => {
    const csv = statementCsv(
      [
        line({
          kind: 'credit',
          amount: '-600',
          tax: '-55',
          net: '-545',
          checkoutFee: null,
          difference: null,
          capped: true,
        }),
      ],
      'UTC',
    );
    expect(csv).toContain('"-5.45","-0.55","-6.00","AUD","","","true"');
  });

  it('stops a seller name from running as a formula', () => {
    const csv = statementCsv([line({ sellerName: '=HYPERLINK("x")' })], 'UTC');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('statementFileName', () => {
  it('is settlement, period and start', () => {
    expect(statementFileName('week', '2026-12-07')).toBe('settlement-week-2026-12-07.csv');
    expect(statementFileName('wee"k/../', '2026-12-07')).toBe('settlement-week-2026-12-07.csv');
  });
});

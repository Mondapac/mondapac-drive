import { describe, expect, it } from 'vitest';
import { exponentOf, formatMoney } from '../ops/money.ts';
import { formatInstant, formatInstantInZone, shortInstant, zoneName } from './format.ts';
import { dateFormat, numberFormat } from './intl.ts';

// The two Market fixtures (CLAUDE.md): AU, and the synthetic ZZ (en-ZZ, JPY: no minor digits).
const AU = { locale: 'en-AU', currency: 'AUD', zone: 'Australia/Brisbane' };
const ZZ = { locale: 'en-ZZ', currency: 'JPY', zone: 'Pacific/Auckland' };

describe('formats follow the Market locale', () => {
  it("formats an instant in the Market's own zone, with no zone on the row", () => {
    const at = '2026-10-09T23:30:00.000Z';
    // Brisbane is UTC+10 all year; Auckland is on daylight time (UTC+13) in October.
    expect(formatInstant(at, AU.locale, AU.zone)).toMatch(/^10 Oct 2026, 9:30\s?am$/i);
    expect(formatInstant(at, ZZ.locale, ZZ.zone)).toMatch(/Oct 10, 2026.*12:30\s?pm$/i);
    for (const { locale, zone } of [AU, ZZ]) {
      expect(formatInstant(at, locale, zone)).not.toMatch(/UTC|GMT/);
    }
  });

  it('writes a short cell time in the zone, with the year only when it differs there', () => {
    const now = new Date('2026-12-31T20:00:00.000Z'); // already 1 Jan 2027 in both zones
    expect(shortInstant('2026-12-31T15:00:00.000Z', AU.locale, AU.zone, now)).toMatch(
      /^1 Jan,? 1:00\s?am$/i,
    );
    expect(shortInstant('2026-12-31T09:00:00.000Z', AU.locale, AU.zone, now)).toMatch(/2026/);
    expect(shortInstant('2026-12-31T12:00:00.000Z', ZZ.locale, ZZ.zone, now)).toMatch(/^Jan 1,/);
  });

  it('names the zone once, by its short name at that instant', () => {
    expect(zoneName(AU.locale, AU.zone, new Date('2026-07-01T00:00:00Z'))).toBe('AEST');
    expect(zoneName(AU.locale, ZZ.zone, new Date('2026-12-01T00:00:00Z'))).toBe('NZDT');
    expect(zoneName(AU.locale, ZZ.zone, new Date('2026-07-01T00:00:00Z'))).toBe('NZST');
  });

  it('keeps the dash for a missing or bad instant in every locale', () => {
    for (const { locale, zone } of [AU, ZZ]) {
      expect(formatInstant(null, locale, zone)).toBe('-');
      expect(formatInstant('nope', locale, zone)).toBe('-');
      expect(shortInstant(null, locale, zone)).toBe('-');
      expect(shortInstant('nope', locale, zone)).toBe('-');
    }
  });

  it('formats minor units exactly in the Market currency', () => {
    expect(formatMoney({ amount: '1999', currency: AU.currency }, AU.locale)).toBe('$19.99');
    expect(formatMoney({ amount: '5', currency: AU.currency }, AU.locale)).toBe('$0.05');
    expect(formatMoney({ amount: '1999', currency: ZZ.currency }, ZZ.locale)).toMatch(/1,999$/);
    expect(formatMoney({ amount: '1999', currency: ZZ.currency }, ZZ.locale)).not.toContain('.');
    // Beyond 2^53: the digits are kept, never rounded through a float.
    expect(formatMoney({ amount: '900719925474099312', currency: AU.currency }, AU.locale)).toBe(
      '$9,007,199,254,740,993.12',
    );
  });

  it('shows a dash for a malformed amount', () => {
    for (const amount of ['x', '1.5', '', '1e3']) {
      expect(formatMoney({ amount, currency: AU.currency }, AU.locale)).toBe('-');
    }
  });

  it('reads the currency exponent from the currency, not the locale', () => {
    expect(exponentOf(AU.currency)).toBe(2);
    expect(exponentOf(ZZ.currency)).toBe(0);
  });
});

describe('Intl format cache', () => {
  it('reuses a formatter per locale and options', () => {
    const options = { dateStyle: 'medium' } as const;
    expect(dateFormat(AU.locale, options)).toBe(dateFormat(AU.locale, options));
    expect(dateFormat(AU.locale, options)).not.toBe(dateFormat(ZZ.locale, options));
    const money = { style: 'currency', currency: AU.currency } as const;
    expect(numberFormat(AU.locale, money)).toBe(numberFormat(AU.locale, money));
    expect(numberFormat(AU.locale, money)).not.toBe(numberFormat(ZZ.locale, money));
  });
});

describe('formatInstantInZone', () => {
  it("shows the holder zone with its short name, and falls back to the Market's zone", () => {
    const iso = '2026-10-09T13:30:00Z';
    expect(formatInstantInZone(iso, AU.locale, 'Australia/Brisbane', AU.zone)).toMatch(
      /11:30\s?pm AEST/i,
    );
    expect(formatInstantInZone(iso, AU.locale, 'Mars/Olympus', ZZ.zone)).toBe(
      formatInstant(iso, AU.locale, ZZ.zone),
    );
    expect(formatInstantInZone(null, AU.locale, 'UTC', AU.zone)).toBe('-');
  });
});

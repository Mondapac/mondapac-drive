import { describe, expect, it } from 'vitest';
import { majorText, minorOf } from './amount.ts';

// Amounts typed into the incident dialogs, in a two-place and a zero-place currency.
describe('incident amounts', () => {
  it.each([
    ['12.5', 'AUD', false, '1250'],
    ['0.05', 'AUD', false, '5'],
    ['20', 'AUD', false, '2000'],
    ['-3', 'AUD', true, '-300'],
    ['-3', 'AUD', false, null],
    ['1.234', 'AUD', false, null],
    ['0', 'AUD', false, null],
    ['', 'AUD', false, null],
    ['abc', 'AUD', false, null],
    ['500', 'JPY', false, '500'],
    ['5.5', 'JPY', false, null],
  ])('reads %s %s (signed %s) as %s', (text, currency, signed, expected) => {
    expect(minorOf(text, currency, signed)).toBe(expected);
  });

  it('shows minor units as an amount to edit', () => {
    expect(majorText('1250', 'AUD')).toBe('12.50');
    expect(majorText('5', 'AUD')).toBe('0.05');
    expect(majorText('-300', 'AUD')).toBe('-3.00');
    expect(majorText('500', 'JPY')).toBe('500');
  });
});

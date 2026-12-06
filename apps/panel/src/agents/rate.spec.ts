import { describe, expect, it } from 'vitest';
import { bpsFromPercent, isCalendarDay, percentText } from './rate.ts';

describe('commission rate text', () => {
  it('shows basis points as a percentage without trailing zeros', () => {
    expect(percentText(250)).toBe('2.5');
    expect(percentText(1000)).toBe('10');
    expect(percentText(5)).toBe('0.05');
    expect(percentText(0)).toBe('0');
    expect(percentText(10_000)).toBe('100');
  });

  it('shows a value out of range or not whole as a dash', () => {
    expect(percentText(-1)).toBe('-');
    expect(percentText(10_001)).toBe('-');
    expect(percentText(2.5)).toBe('-');
  });

  it('reads what an admin typed as basis points, exactly', () => {
    expect(bpsFromPercent('2.5')).toBe(250);
    expect(bpsFromPercent('2,5')).toBe(250);
    expect(bpsFromPercent(' 10 % ')).toBe(1000);
    expect(bpsFromPercent('0.05')).toBe(5);
    expect(bpsFromPercent('100')).toBe(10_000);
    // 0.29 is not exact as a float; the text path keeps it.
    expect(bpsFromPercent('0.29')).toBe(29);
  });

  it('refuses a rate over 100 %, three decimals, a sign or words', () => {
    for (const typed of ['100.01', '2.555', '-1', '1e2', 'ten', '', '.5']) {
      expect(bpsFromPercent(typed)).toBeNull();
    }
  });

  it('knows a real calendar day', () => {
    expect(isCalendarDay('2026-12-01')).toBe(true);
    expect(isCalendarDay('2026-02-29')).toBe(false);
    expect(isCalendarDay('2028-02-29')).toBe(true);
    expect(isCalendarDay('2026-12-1')).toBe(false);
  });
});

import { formatMonth, monthBefore, monthsUpTo, todayIn } from './days.ts';

describe('hub days and months', () => {
  it('finds the month before, across a year end', () => {
    expect(monthBefore('2026-12-06')).toBe('2026-11');
    expect(monthBefore('2027-01-01')).toBe('2026-12');
  });

  it('spans the last twelve months up to this one', () => {
    expect(monthsUpTo('2026-12-06', 12)).toEqual({ from: '2026-01', to: '2026-12' });
    expect(monthsUpTo('2027-03-31', 12)).toEqual({ from: '2026-04', to: '2027-03' });
  });

  it('takes today in the holder zone, UTC without one', () => {
    const now = new Date('2026-12-06T20:30:00Z');
    expect(todayIn(null, now)).toBe('2026-12-06');
    expect(todayIn('Pacific/Auckland', now)).toBe('2026-12-07');
    expect(todayIn('Not/AZone', now)).toBe('2026-12-06');
  });

  it('names a month in the locale', () => {
    expect(formatMonth('2026-12', 'en-GB')).toBe('December 2026');
    expect(formatMonth('bad', 'en-GB')).toBe('bad');
  });
});

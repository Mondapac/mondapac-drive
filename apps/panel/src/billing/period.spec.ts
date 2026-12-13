import { describe, expect, it } from 'vitest';
import {
  isPeriodStart,
  lastDayOf,
  lastEndedStart,
  periodEndOf,
  periodIsOpen,
  todayIn,
} from './period.ts';

describe('period starts', () => {
  it('takes a Monday for a week and the 1st for a month', () => {
    expect(isPeriodStart('week', '2026-12-14')).toBe(true);
    expect(isPeriodStart('week', '2026-12-15')).toBe(false);
    expect(isPeriodStart('month', '2026-12-01')).toBe(true);
    expect(isPeriodStart('month', '2026-12-14')).toBe(false);
  });

  it('refuses text that is not a real date', () => {
    expect(isPeriodStart('month', '2026-02-30')).toBe(false);
    expect(isPeriodStart('week', '14/12/2026')).toBe(false);
    expect(isPeriodStart('week', '')).toBe(false);
  });
});

describe('period end', () => {
  it('is the day after the last day', () => {
    expect(periodEndOf('week', '2026-12-28')).toBe('2027-01-04');
    expect(periodEndOf('month', '2026-12-01')).toBe('2027-01-01');
    expect(periodEndOf('month', '2026-02-01')).toBe('2026-03-01');
    expect(periodEndOf('week', 'nope')).toBeNull();
    expect(lastDayOf('2027-01-04')).toBe('2027-01-03');
  });

  it('is open until its end day has come', () => {
    expect(periodIsOpen('2026-12-21', '2026-12-20')).toBe(true);
    expect(periodIsOpen('2026-12-21', '2026-12-21')).toBe(false);
  });
});

describe('the usual period to settle', () => {
  it('is the last week or month that has ended', () => {
    // 2026-12-13 is a Sunday: this week began on 2026-12-07, so the last ended one began 11-30.
    expect(lastEndedStart('week', '2026-12-13')).toBe('2026-11-30');
    expect(lastEndedStart('week', '2026-12-14')).toBe('2026-12-07');
    expect(lastEndedStart('month', '2026-12-13')).toBe('2026-11-01');
    expect(lastEndedStart('month', '2027-01-02')).toBe('2026-12-01');
  });
});

describe('todayIn', () => {
  it('reads the calendar day of the zone, not of UTC', () => {
    const at = new Date('2026-12-12T20:00:00Z');
    expect(todayIn('Australia/Brisbane', at)).toBe('2026-12-13');
    expect(todayIn('UTC', at)).toBe('2026-12-12');
  });
});

import { describe, expect, it } from 'vitest';
import {
  addDays,
  chartHours,
  clockLabel,
  dayLabel,
  endClock,
  fitsInDay,
  isMonday,
  lengthOptions,
  longDayLabel,
} from './week.ts';

describe('shift plan dates', () => {
  it('knows a Monday from any other day and from nonsense', () => {
    expect(isMonday('2026-12-14')).toBe(true);
    expect(isMonday('2026-12-13')).toBe(false);
    expect(isMonday('2026-02-30')).toBe(false);
    expect(isMonday('Monday')).toBe(false);
  });

  it('moves by calendar days across month and year ends, with no zone in it', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2026-03-02', -7)).toBe('2026-02-23');
    expect(addDays('2026-10-05', 7)).toBe('2026-10-12');
    expect(addDays('nope', 7)).toBeNull();
  });

  it('labels a day by itself in the locale', () => {
    expect(dayLabel('2026-12-14', 'en-AU')).toMatch(/Mon/);
    expect(dayLabel('2026-12-14', 'en-AU')).toMatch(/14/);
    expect(longDayLabel('2026-12-14', 'en-AU')).toMatch(/Monday/);
    expect(dayLabel('x', 'en-AU')).toBe('x');
  });
});

describe('shift plan times', () => {
  it('shows clock times in the locale and the end of a shift', () => {
    expect(clockLabel('08:00', 'en-AU')).toMatch(/8:00\s?am/i);
    expect(clockLabel('bad', 'en-AU')).toBe('bad');
    expect(endClock('08:00', 480, 'en-AU')).toMatch(/4:00\s?pm/i);
    expect(endClock('18:00', 360, 'en-AU')).toMatch(/12:00\s?am/i);
  });

  it('fits a shift in its day, on a quarter hour', () => {
    expect(fitsInDay('08:00', 480)).toBe(true);
    expect(fitsInDay('18:00', 360)).toBe(true);
    expect(fitsInDay('18:00', 361)).toBe(false);
    expect(fitsInDay('08:10', 480)).toBe(false);
    expect(fitsInDay('x', 480)).toBe(false);
  });

  it("offers 1 to 12 hours, and keeps a shift's own odd length", () => {
    const list = lengthOptions(null);
    expect(list[0]).toBe(60);
    expect(list.at(-1)).toBe(720);
    expect(list).not.toContain(435);
    expect(lengthOptions(435)).toContain(435);
    expect(lengthOptions(435)).toEqual([...lengthOptions(435)].sort((a, b) => a - b));
  });

  it('charts the working day, widened to any hour with a figure', () => {
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, planned: 0, expected: 0 }));
    expect(chartHours(hours).map((h) => h.hour)[0]).toBe(6);
    expect(chartHours(hours).at(-1)?.hour).toBe(21);
    const wide = hours.map((h) => (h.hour === 3 || h.hour === 23 ? { ...h, expected: 1 } : h));
    expect(chartHours(wide).map((h) => h.hour)[0]).toBe(3);
    expect(chartHours(wide).at(-1)?.hour).toBe(23);
  });
});

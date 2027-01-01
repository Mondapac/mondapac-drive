import { describe, expect, it } from 'vitest';
import {
  accuracyPath,
  accuracyTone,
  areaOf,
  busySlots,
  coveredBy,
  endOf,
  forecastPath,
  shadeOf,
  totalsOf,
  type ForecastDay,
  type OpenShift,
} from './model.ts';

const slot = (start: string, expected: number, suggested: number, booked: number) => ({
  start,
  expected,
  suggested,
  booked,
  gap: Math.max(0, suggested - booked),
});

const day: ForecastDay = {
  date: '2027-01-05',
  event: null,
  slots: [
    slot('00:00', 0, 0, 0),
    slot('11:00', 2.5, 2, 1),
    slot('11:30', 0, 0, 0),
    slot('12:00', 4, 3, 3),
    slot('12:30', 0, 0, 0),
  ],
  gaps: [{ date: '2027-01-05', start: '11:00', minutes: 120, wanted: 1 }],
};

describe('forecast page model', () => {
  it('takes an area code from the query and builds the API paths', () => {
    expect(areaOf('north')).toBe('north');
    expect(areaOf(['zz-central', 'x'])).toBe('zz-central');
    expect(areaOf('../x')).toBeNull();
    expect(areaOf(undefined)).toBeNull();
    expect(forecastPath(null)).toBe('forecasting/admin/forecast');
    expect(accuracyPath('a b')).toBe('forecasting/admin/accuracy?area=a%20b');
  });

  it('keeps the slots from the first to the last busy one', () => {
    expect(busySlots(day).map((s) => s.start)).toEqual(['11:00', '11:30', '12:00']);
    expect(busySlots({ ...day, slots: [slot('00:00', 0, 0, 0)] })).toEqual([]);
  });

  it('adds up a day', () => {
    expect(totalsOf(day, 30)).toEqual({
      expected: 6.5,
      peakSuggested: 3,
      shortSlots: 1,
      missingCourierHours: 0.5,
    });
  });

  it('gives the end of a span, past midnight too', () => {
    expect(endOf('11:00', 120)).toBe('13:00');
    expect(endOf('23:00', 90)).toBe('00:30+1');
  });

  it('finds an open shift that covers a gap', () => {
    const gap = day.gaps[0]!;
    const shift: OpenShift = {
      id: 'a',
      serviceAreaCode: 'north',
      date: gap.date,
      start: gap.start,
      minutes: 120,
      wanted: 1,
      taken: 0,
      status: 'open',
    };
    expect(coveredBy(gap, 'north', [shift])).toBe(shift);
    expect(coveredBy(gap, 'south', [shift])).toBeUndefined();
    expect(coveredBy(gap, 'north', [{ ...shift, minutes: 60 }])).toBeUndefined();
    expect(coveredBy(gap, 'north', [{ ...shift, status: 'cancelled' }])).toBeUndefined();
  });

  it('reads accuracy and shades', () => {
    expect(accuracyTone(null)).toBe('neutral');
    expect(accuracyTone(10)).toBe('success');
    expect(accuracyTone(30)).toBe('attention');
    expect(accuracyTone(80)).toBe('critical');
    expect(shadeOf(0, 4)).toBe(0);
    expect(shadeOf(1, 4)).toBe(1);
    expect(shadeOf(4, 4)).toBe(4);
    expect(shadeOf(3, 0)).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { changeOf, rangeOf, type Figures } from './overview.ts';

const base: Figures = {
  booked: 100,
  delivered: 90,
  onTimePercent: 94,
  toPickupMinutes: 17,
  toDropoffMinutes: 21,
  failedPercent: 1.5,
  cancelled: 4,
  coldBreaches: 0,
  feesMinor: 250_000,
};

describe('rangeOf', () => {
  it('reads a known range and falls back to today', () => {
    expect(rangeOf('7d')).toBe('7d');
    expect(rangeOf('30d')).toBe('30d');
    expect(rangeOf('1y')).toBe('today');
    expect(rangeOf(['7d'])).toBe('today');
    expect(rangeOf(undefined)).toBe('today');
  });
});

describe('changeOf', () => {
  it('gives counts and money in percent of the period before', () => {
    expect(changeOf('booked', { ...base, booked: 109 }, base)).toEqual({
      kind: 'percent',
      amount: 9,
      direction: 'up',
      sentiment: 'good',
    });
    expect(changeOf('feesMinor', { ...base, feesMinor: 200_000 }, base)).toMatchObject({
      amount: 20,
      direction: 'down',
      sentiment: 'bad',
    });
  });

  it('gives rates in points and times in minutes, lower being better where it is', () => {
    expect(changeOf('onTimePercent', { ...base, onTimePercent: 93.4 }, base)).toEqual({
      kind: 'points',
      amount: 0.6,
      direction: 'down',
      sentiment: 'bad',
    });
    expect(changeOf('toPickupMinutes', { ...base, toPickupMinutes: 15 }, base)).toEqual({
      kind: 'minutes',
      amount: 2,
      direction: 'down',
      sentiment: 'good',
    });
    expect(changeOf('cancelled', { ...base, cancelled: 4 }, base)).toMatchObject({
      direction: 'flat',
      sentiment: 'neutral',
    });
  });

  it('says nothing when a side is missing or a count grew from zero', () => {
    expect(changeOf('onTimePercent', base, { ...base, onTimePercent: null })).toEqual({
      kind: 'none',
    });
    expect(changeOf('coldBreaches', { ...base, coldBreaches: 2 }, base)).toEqual({ kind: 'none' });
  });
});

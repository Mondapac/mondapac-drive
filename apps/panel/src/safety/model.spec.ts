import { describe, expect, it } from 'vitest';
import {
  ALERT_FILTERS,
  choiceOf,
  emergencyFirst,
  isActive,
  latitudeOf,
  localMinute,
  longitudeOf,
  radiusOf,
  telHref,
} from './model.ts';

describe('safety rules', () => {
  it('takes a known query value, else the first choice', () => {
    expect(choiceOf('shadow', ALERT_FILTERS)).toBe('shadow');
    expect(choiceOf('x&status=all', ALERT_FILTERS)).toBe('active');
    expect(choiceOf(['closed'], ALERT_FILTERS)).toBe('active');
  });

  it('puts emergencies first and keeps the order otherwise', () => {
    const rows = [
      { id: 1, kind: 'long-stop' },
      { id: 2, kind: 'emergency' },
      { id: 3, kind: 'missed-check-in' },
      { id: 4, kind: 'emergency' },
    ] as const;
    expect(emergencyFirst(rows).map((row) => row.id)).toEqual([2, 4, 1, 3]);
  });

  it('calls an alert active until it is resolved or cancelled', () => {
    expect((['checking', 'open', 'acknowledged'] as const).map(isActive)).toEqual([
      true,
      true,
      true,
    ]);
    expect((['resolved', 'cancelled'] as const).map(isActive)).toEqual([false, false]);
  });

  it('reads coordinates and a radius from text', () => {
    expect(latitudeOf(' -41.5 ')).toBe(-41.5);
    expect(latitudeOf('91')).toBeNull();
    expect(longitudeOf('174.7633')).toBe(174.7633);
    expect(longitudeOf('1e2')).toBeNull();
    expect(radiusOf('500')).toBe(500);
    expect(radiusOf('0')).toBeNull();
    expect(radiusOf('2.5')).toBeNull();
  });

  it('keeps only digits and a leading plus in a phone link', () => {
    expect(telHref('+64 (21) 555-010')).toBe('tel:+6421555010');
    expect(telHref('0400 000 000;ext=1')).toBe('tel:04000000001');
  });

  it('writes now as local time of the Market zone', () => {
    const now = new Date('2026-12-31T13:30:00Z');
    expect(localMinute(now, 'Pacific/Auckland')).toBe('2027-01-01T02:30');
    expect(localMinute(now, 'Australia/Brisbane')).toBe('2026-12-31T23:30');
  });
});

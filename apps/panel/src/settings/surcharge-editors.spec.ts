import { describe, expect, it } from 'vitest';
import {
  holidaysFrom,
  holidaysValue,
  MAX_PEAK_WINDOWS,
  peakWindowsFrom,
  peakWindowsValue,
} from './surcharge-editors.tsx';

describe('peak windows', () => {
  it('reads API rows and drops malformed ones', () => {
    expect(
      peakWindowsFrom([
        { days: ['fri', 'mon', 'x'], start: '17:00', end: '19:00' },
        null,
        { start: 1 },
      ]),
    ).toEqual([{ days: ['mon', 'fri'], start: '17:00', end: '19:00' }]);
    expect(peakWindowsFrom('nope')).toEqual([]);
  });

  it('writes a valid list', () => {
    expect(peakWindowsValue([{ days: ['tue'], start: '07:00', end: '09:30' }])).toEqual([
      { days: ['tue'], start: '07:00', end: '09:30' },
    ]);
  });

  it('refuses a window with no day, a bad time, or an end before its start', () => {
    expect(peakWindowsValue([{ days: [], start: '07:00', end: '09:00' }])).toBeUndefined();
    expect(peakWindowsValue([{ days: ['mon'], start: '7am', end: '09:00' }])).toBeUndefined();
    expect(peakWindowsValue([{ days: ['mon'], start: '10:00', end: '09:00' }])).toBeUndefined();
  });

  it('refuses more windows than the Market file allows', () => {
    const row = { days: ['mon'] as const, start: '07:00', end: '08:00' };
    expect(
      peakWindowsValue(Array.from({ length: MAX_PEAK_WINDOWS + 1 }, () => row)),
    ).toBeUndefined();
  });
});

describe('holiday dates', () => {
  it('reads API rows', () => {
    expect(holidaysFrom([{ date: '2026-12-25', label: 'Christmas' }, { date: 3 }])).toEqual([
      { date: '2026-12-25', label: 'Christmas' },
    ]);
  });

  it('drops blank rows and trims names', () => {
    expect(
      holidaysValue([
        { date: '2026-12-25', label: ' Christmas ' },
        { date: '', label: '' },
      ]),
    ).toEqual([{ date: '2026-12-25', label: 'Christmas' }]);
  });

  it('refuses a malformed, unnamed or repeated date', () => {
    expect(holidaysValue([{ date: '25/12/2026', label: 'Christmas' }])).toBeUndefined();
    expect(holidaysValue([{ date: '2026-12-25', label: ' ' }])).toBeUndefined();
    expect(
      holidaysValue([
        { date: '2026-12-25', label: 'A' },
        { date: '2026-12-25', label: 'B' },
      ]),
    ).toBeUndefined();
  });
});

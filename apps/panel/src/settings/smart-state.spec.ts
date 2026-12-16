import { describe, expect, it } from 'vitest';
import {
  SMART_PATHS,
  areaModesFrom,
  areaModesValue,
  coldFrom,
  coldValue,
  escalationFrom,
  escalationValue,
  etaFrom,
  etaValue,
  reasonsFrom,
  reasonsValue,
  sameValue,
  smartFrom,
  smartValue,
  windowsFrom,
  windowsValue,
  type ModeWindow,
} from './smart-state.ts';

const ETA = { source: 'hybrid', topK: 8, googleTop: 3, googleMonthlyCap: 9000 };
const COLD = { priority: true, maxMinutes: { chilled: 60, frozen: 45 } };
const ESCALATION = {
  radius: { enabled: false, fromRound: 3, factor: 1.5 },
  wave: { enabled: true, fromRound: 4, size: 3 },
};
const window = (over: Partial<ModeWindow> = {}): ModeWindow => ({
  days: [1, 2, 3, 4, 5],
  start: '17:00',
  end: '19:00',
  mode: 'assisted',
  areas: [],
  ...over,
});

describe('smart dispatch editors', () => {
  it('round-trips the travel time and refuses values outside the rules', () => {
    expect(etaValue(etaFrom(ETA))).toEqual(ETA);
    expect(etaValue({ ...etaFrom(ETA), source: 'mapbox' })).toBeUndefined();
    expect(etaValue({ ...etaFrom(ETA), topK: '0' })).toBeUndefined();
    expect(etaValue({ ...etaFrom(ETA), topK: '26' })).toBeUndefined();
    expect(etaValue({ ...etaFrom(ETA), googleTop: '11' })).toBeUndefined();
    expect(etaValue({ ...etaFrom(ETA), googleMonthlyCap: '1.5' })).toBeUndefined();
    expect(etaValue({ ...etaFrom(ETA), googleMonthlyCap: '0' })).toMatchObject({
      googleMonthlyCap: 0,
    });
    expect(etaValue(etaFrom(null))).toBeUndefined();
  });

  it('round-trips cold chain; 0 is no limit, and a limit above 600 is refused', () => {
    expect(coldValue(coldFrom(COLD))).toEqual(COLD);
    expect(coldValue({ ...coldFrom(COLD), frozen: '0' })).toMatchObject({
      maxMinutes: { chilled: 60, frozen: 0 },
    });
    expect(coldValue({ ...coldFrom(COLD), chilled: '601' })).toBeUndefined();
    expect(coldValue({ ...coldFrom(COLD), chilled: '' })).toBeUndefined();
  });

  it('round-trips escalation and checks rounds, factor and wave size', () => {
    expect(escalationValue(escalationFrom(ESCALATION))).toEqual(ESCALATION);
    const state = escalationFrom(ESCALATION);
    expect(
      escalationValue({ ...state, radius: { ...state.radius, fromRound: '1' } }),
    ).toBeUndefined();
    expect(
      escalationValue({ ...state, radius: { ...state.radius, factor: '3.5' } }),
    ).toBeUndefined();
    expect(
      escalationValue({ ...state, radius: { ...state.radius, factor: '2.25' } }),
    ).toBeDefined();
    expect(escalationValue({ ...state, wave: { ...state.wave, size: '21' } })).toBeUndefined();
  });

  it('keeps decline reasons unique, in list order, and at least one', () => {
    expect(reasonsFrom(['other', 'on-break', 'junk', 'on-break'])).toEqual(['on-break', 'other']);
    expect(reasonsValue(['other', 'vehicle-problem'])).toEqual(['vehicle-problem', 'other']);
    expect(reasonsValue([])).toBeUndefined();
  });

  it('writes only the areas with their own mode', () => {
    expect(areaModesFrom({ north: 'manual', south: 'bogus', 'Bad Code': 'manual' })).toEqual({
      north: 'manual',
    });
    expect(areaModesValue({ north: 'manual', south: '' })).toEqual({ north: 'manual' });
    expect(areaModesValue({})).toEqual({});
  });

  it('checks mode windows: days, times, mode, areas, at most 20', () => {
    const value = [{ days: [1, 2, 3, 4, 5], start: '17:00', end: '19:00', mode: 'assisted' }];
    expect(windowsValue(windowsFrom(value))).toEqual(value);
    expect(windowsValue([window({ areas: ['north'] })])).toEqual([
      { ...value[0], areas: ['north'] },
    ]);
    expect(windowsValue([window({ days: [] })])).toBeUndefined();
    expect(windowsValue([window({ days: [1, 1] })])).toBeUndefined();
    expect(windowsValue([window({ start: '19:00', end: '17:00' })])).toBeUndefined();
    expect(windowsValue([window({ start: '9:00' })])).toBeUndefined();
    expect(windowsValue([window({ mode: '' })])).toBeUndefined();
    expect(windowsValue([window({ areas: ['north', 'north'] })])).toBeUndefined();
    expect(windowsValue(Array.from({ length: 21 }, () => window()))).toBeUndefined();
    expect(windowsValue([])).toEqual([]);
    expect(windowsFrom([{ start: 1 }, 'x'])).toEqual([]);
  });

  it('reads the values in force into one state and back by path', () => {
    const values: Record<string, unknown> = {
      [SMART_PATHS.eta]: ETA,
      [SMART_PATHS.coldChain]: COLD,
      [SMART_PATHS.escalation]: ESCALATION,
      [SMART_PATHS.declineReasons]: ['other'],
      [SMART_PATHS.areaModes]: { north: 'manual' },
      [SMART_PATHS.windows]: [],
    };
    const state = smartFrom((path) => values[path]);
    for (const [path, value] of Object.entries(values)) {
      expect(sameValue(smartValue(state, path), value)).toBe(true);
    }
    expect(smartValue(state, 'dispatch.smart.unknown')).toBeUndefined();
  });

  it('compares values whatever their key order', () => {
    expect(sameValue({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue(undefined, null)).toBe(true);
  });
});

import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import type { OperatingHours } from '../domain/market-settings';
import { hoursIn } from './pricing';

// Hours of one service area (owner decision 2026-12-16): an area with its own hours uses them,
// any other area follows the Market's.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
] as const)('hours by area in %s', (_code, marketId) => {
  const base = markets.get(marketId);
  const open = (from: string, to: string): OperatingHours => ({
    week: {
      mon: { open: from, close: to },
      tue: { open: from, close: to },
      wed: { open: from, close: to },
      thu: { open: from, close: to },
      fri: { open: from, close: to },
      sat: null,
      sun: null,
    },
    closedDates: [],
  });
  const market = open('07:00', '21:00');
  const north = open('08:00', '18:00');
  const settings = { ...base, operatingHours: market, areaHours: { north } };

  it('uses an area’s own hours', () => {
    expect(hoursIn(settings, 'north')).toBe(north);
  });

  it('falls back to the Market’s hours for any other area', () => {
    expect(hoursIn(settings, 'south')).toBe(market);
    expect(hoursIn({ ...settings, areaHours: {} }, 'north')).toBe(market);
  });

  it('never reads an inherited key as an area', () => {
    expect(hoursIn(settings, 'constructor')).toBe(market);
  });
});

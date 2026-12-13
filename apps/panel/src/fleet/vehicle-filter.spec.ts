import { describe, expect, it } from 'vitest';
import { parseVehicleFilter, vehiclesApiQuery, vehiclesHref } from './vehicle-filter.ts';

describe('Vehicles page filters', () => {
  it('reads the URL, drops unknown values, and maps to the API query', () => {
    const filter = parseVehicleFilter({ type: 'van', state: 'out-of-use', cold: 'yes', x: '1' });
    expect(filter).toEqual({ type: 'van', state: 'out-of-use', cold: 'yes', after: null });
    expect(vehiclesApiQuery(filter, 50)).toBe('?type=van&active=false&coldChain=true&limit=50');
    expect(vehiclesHref(filter)).toBe('/couriers/vehicles?type=van&state=out-of-use&cold=yes');
    expect(parseVehicleFilter({ type: 'boat', state: 'gone', after: 'nope' })).toEqual({
      type: null,
      state: null,
      cold: null,
      after: null,
    });
    expect(vehiclesHref({})).toBe('/couriers/vehicles');
  });
});

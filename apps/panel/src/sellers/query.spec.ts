import { describe, expect, it } from 'vitest';
import {
  parseSellerQuery,
  sellerHref,
  sellerKeyFromSegment,
  sellersApiPath,
  sellersHref,
  sortSellers,
} from './query.ts';
import type { SellerRow } from './types.ts';

const row = (name: string, over: Partial<SellerRow> = {}): SellerRow => ({
  sellerKey: name.toLowerCase(),
  name,
  pickupAddress: '1 Test St',
  pickupSuburb: null,
  pickupPostcode: '4000',
  deliveries: 10,
  delivered: 8,
  failed: 2,
  cancelled: 0,
  failureRatePercent: 20,
  latePickups: 1,
  lastBookedAt: '2026-12-10T00:00:00.000Z',
  ...over,
});

describe('seller list query', () => {
  it('defaults to 30 days, most deliveries first', () => {
    expect(parseSellerQuery({})).toEqual({ q: null, days: 30, sort: 'deliveries' });
  });

  it('keeps a known range and sort and drops anything else', () => {
    expect(parseSellerQuery({ q: ' Zay ', days: '7', sort: 'late' })).toEqual({
      q: 'Zay',
      days: 7,
      sort: 'late',
    });
    expect(parseSellerQuery({ days: '45', sort: 'bogus', q: ['a', 'b'] })).toEqual({
      q: null,
      days: 30,
      sort: 'deliveries',
    });
  });

  it('builds the panel URL without defaults and the API path with a lower-case search', () => {
    expect(sellersHref({ q: null, days: 30, sort: 'deliveries' })).toBe('/sellers');
    expect(sellersHref({ q: 'Zay', days: 90, sort: 'name' })).toBe(
      '/sellers?q=Zay&days=90&sort=name',
    );
    expect(sellersApiPath({ q: 'Zay & Co', days: 7, sort: 'name' })).toBe(
      'delivery/admin/sellers?days=7&q=zay+%26+co',
    );
  });

  it('encodes a seller key in the page link', () => {
    expect(sellerHref('crescent halal/meats', 30)).toBe('/sellers/crescent%20halal%2Fmeats');
    expect(sellerHref('a', 7)).toBe('/sellers/a?days=7');
  });

  it('reads a key from a path segment', () => {
    expect(sellerKeyFromSegment('crescent%20halal')).toBe('crescent halal');
    // A malformed escape is taken as already decoded (a literal `%` in a name).
    expect(sellerKeyFromSegment('100% halal')).toBe('100% halal');
    expect(sellerKeyFromSegment('..')).toBeNull();
    expect(sellerKeyFromSegment('%2E')).toBeNull();
    expect(sellerKeyFromSegment('a%00')).toBeNull();
    expect(sellerKeyFromSegment('x'.repeat(121))).toBeNull();
  });
});

describe('sortSellers', () => {
  const rows = [
    row('Bravo', { deliveries: 5, failureRatePercent: 50, latePickups: 9 }),
    row('Alpha', { deliveries: 5, failureRatePercent: 10, latePickups: 0 }),
    row('Charlie', { deliveries: 20, lastBookedAt: '2026-12-12T00:00:00.000Z' }),
  ];
  const names = (sort: Parameters<typeof sortSellers>[1]) =>
    sortSellers(rows, sort).map((entry) => entry.name);

  it('orders by each column and breaks ties by name', () => {
    expect(names('deliveries')).toEqual(['Charlie', 'Alpha', 'Bravo']);
    expect(names('failure')).toEqual(['Bravo', 'Charlie', 'Alpha']);
    expect(names('late')).toEqual(['Bravo', 'Charlie', 'Alpha']);
    expect(names('name')).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(names('recent')[0]).toBe('Charlie');
  });

  it('does not change the rows it was given', () => {
    const before = rows.map((entry) => entry.name);
    sortSellers(rows, 'name');
    expect(rows.map((entry) => entry.name)).toEqual(before);
  });
});

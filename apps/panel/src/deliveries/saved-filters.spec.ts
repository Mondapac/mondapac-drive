import { describe, expect, it } from 'vitest';
import { parseListFilter, listHref, apiQuery } from './filters.ts';
import {
  SAVED_FILTER_LIMIT,
  decodeSaved,
  encodeSaved,
  saveFilter,
  savedHref,
} from './saved-filters.ts';

describe('saved filters of the delivery list', () => {
  it('saves the filter without its page cursor, and reads it back', () => {
    const outcome = saveFilter([], '  Late today ', '/deliveries?show=attention&before=abc');
    expect(outcome).toEqual({
      kind: 'saved',
      filters: [{ name: 'Late today', href: '/deliveries?show=attention' }],
    });
    if (outcome.kind !== 'saved') return;
    expect(decodeSaved(encodeSaved(outcome.filters))).toEqual(outcome.filters);
  });

  it('replaces a filter saved under the same name', () => {
    const first = saveFilter([], 'Mine', '/deliveries?show=active');
    if (first.kind !== 'saved') throw new Error('not saved');
    const second = saveFilter(first.filters, 'Mine', '/deliveries?show=done');
    expect(second).toEqual({
      kind: 'saved',
      filters: [{ name: 'Mine', href: '/deliveries?show=done' }],
    });
  });

  it('refuses a blank or long name, another page, and more than the limit', () => {
    expect(saveFilter([], '  ', '/deliveries').kind).toBe('invalid');
    expect(saveFilter([], 'x'.repeat(41), '/deliveries').kind).toBe('invalid');
    expect(saveFilter([], 'Elsewhere', '/couriers').kind).toBe('invalid');
    expect(savedHref('https://evil.example/deliveries')).toBeNull();
    const full = Array.from({ length: SAVED_FILTER_LIMIT }, (_, i) => ({
      name: `F${i}`,
      href: '/deliveries',
    }));
    expect(saveFilter(full, 'One more', '/deliveries').kind).toBe('limit');
  });

  it('drops malformed stored entries, such as a link that leaves the list', () => {
    expect(
      decodeSaved([
        '/deliveries?show=done|Done',
        'javascript:alert(1)|Bad',
        'no-bar',
        '/deliveries|',
        '/deliveries?show=done|Done',
      ]),
    ).toEqual([{ name: 'Done', href: '/deliveries?show=done' }]);
  });
});

describe('booked order of the delivery list', () => {
  it('keeps order=oldest in the list URL and the API query, and leaves the default out', () => {
    const oldest = parseListFilter({ order: 'oldest', show: 'done' });
    expect(oldest.oldest).toBe(true);
    expect(listHref(oldest)).toBe('/deliveries?show=done&order=oldest');
    expect(apiQuery(oldest, null)).toContain('order=oldest');
    const newest = parseListFilter({ order: 'sideways' });
    expect(newest.oldest).toBeUndefined();
    expect(listHref(newest)).toBe('/deliveries');
  });
});

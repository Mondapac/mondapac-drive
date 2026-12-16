import { describe, expect, it } from 'vitest';
import { columnsFrom, columnsValue, DEFAULT_COLUMNS, MAX_PICKED, pickedIds } from './columns.ts';
import { orderOf, parseListFilter, sortsOf } from './filters.ts';

const ID_A = '0b6f5a52-3a43-4d55-9d0e-2f3c8f4d0a11';
const ID_B = '6e1c3d2a-9b7f-4c1e-8a2d-5f4e3b2a1c00';

describe('column picker cookie', () => {
  it('shows the defaults when the browser made no choice', () => {
    expect([...columnsFrom(undefined)]).toEqual([...DEFAULT_COLUMNS]);
    expect([...columnsFrom('  ')]).toEqual([...DEFAULT_COLUMNS]);
  });

  it('keeps known columns and drops unknown ones', () => {
    expect([...columnsFrom('fee, vehicle,secret')]).toEqual(['fee', 'vehicle']);
  });

  it('reads "none" as every optional column hidden, and writes it back', () => {
    expect(columnsFrom('none').size).toBe(0);
    expect(columnsValue(new Set())).toBe('none');
  });

  it('writes a choice in column order', () => {
    expect(columnsValue(new Set(['fee', 'status'] as const))).toBe('status,fee');
  });
});

describe('selected export ids', () => {
  it('is every row when absent', () => {
    expect(pickedIds(null)).toBeNull();
  });

  it('reads 1 to 100 UUIDs, in any case', () => {
    expect(pickedIds(`${ID_A},${ID_B.toUpperCase()}`)).toEqual(new Set([ID_A, ID_B]));
  });

  it('refuses a malformed id, an empty list or too many', () => {
    expect(pickedIds('not-an-id')).toBe('invalid');
    expect(pickedIds('')).toBe('invalid');
    expect(pickedIds(Array.from({ length: MAX_PICKED + 1 }, () => ID_A).join(','))).toBe('invalid');
  });
});

describe('column sort', () => {
  it('sorts newest booked first by default, and the Fee header starts high first', () => {
    const filter = parseListFilter({});
    expect(orderOf(filter)).toBeNull();
    const sorts = sortsOf(filter);
    expect(sorts.booked.state).toBe('descending');
    expect(sorts.booked.href).toContain('order=oldest');
    expect(sorts.fee.state).toBeNull();
    expect(sorts.fee.href).toContain('order=fee-high');
  });

  it('reads a fee order from the URL and flips it on the Fee header', () => {
    const filter = parseListFilter({ order: 'fee-high' });
    expect(orderOf(filter)).toBe('fee-high');
    const sorts = sortsOf(filter);
    expect(sorts.fee.state).toBe('descending');
    expect(sorts.fee.href).toContain('order=fee-low');
    expect(sorts.booked.state).toBeNull();
    expect(sorts.booked.href).not.toContain('order=fee');
  });

  it('ignores an unknown order', () => {
    expect(orderOf(parseListFilter({ order: 'fee-sideways' }))).toBeNull();
  });
});

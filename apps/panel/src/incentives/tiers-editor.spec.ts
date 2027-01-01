import { describe, expect, it } from 'vitest';
import { tierRowsFrom, tierRowsValue } from './tiers-editor.tsx';

const levels = [
  { code: 'base', minDeliveries: 0, earlyBookingMinutes: 0 },
  { code: 'silver', minDeliveries: 60, earlyBookingMinutes: 60 },
];

describe('tier levels editor', () => {
  it('round trips valid levels', () => {
    expect(tierRowsValue(tierRowsFrom(levels))).toEqual(levels);
  });

  it.each([
    [[{ ...levels[1]! }]],
    [[levels[0]!, { ...levels[1]!, minDeliveries: 0 }]],
    [[levels[0]!, { ...levels[1]!, code: 'base' }]],
    [[levels[0]!, { ...levels[1]!, code: 'Silver tier' }]],
    [[]],
  ])('refuses %j', (bad) => {
    expect(tierRowsValue(tierRowsFrom(bad))).toBeUndefined();
  });
});

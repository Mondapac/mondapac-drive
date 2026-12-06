import { describe, expect, it } from 'vitest';
import { fixedWindowLimiter } from './rate-limit.ts';

describe('fixedWindowLimiter', () => {
  it('admits the limit per address per window', () => {
    const limiter = fixedWindowLimiter(2, 60_000);
    expect([1, 2, 3].map(() => limiter.take('203.0.113.7', 0))).toEqual([true, true, false]);
    expect(limiter.take('203.0.113.8', 10)).toBe(true);
    expect(limiter.take('203.0.113.7', 60_000)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { fixedWindowLimiter } from './rate-limit.ts';

describe('fixedWindowLimiter', () => {
  it('admits the limit per address per window', () => {
    const limiter = fixedWindowLimiter(2, 60_000);
    expect([1, 2, 3].map(() => limiter.take('203.0.113.7', 0))).toEqual([true, true, false]);
    expect(limiter.take('203.0.113.8', 10)).toBe(true);
    expect(limiter.take('203.0.113.7', 60_000)).toBe(true);
  });

  it('forgets the oldest address when full, keeping the others', () => {
    const limiter = fixedWindowLimiter(1, 60_000, 2);
    expect(limiter.take('a', 0)).toBe(true);
    expect(limiter.take('b', 0)).toBe(true);
    expect(limiter.take('c', 0)).toBe(true);
    expect(limiter.take('b', 1)).toBe(false);
    expect(limiter.take('a', 1)).toBe(true);
  });
});
